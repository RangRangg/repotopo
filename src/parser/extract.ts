import { createHash } from "node:crypto";
import type Parser from "web-tree-sitter";
import type {
  DbQueryInfo,
  LanguageId,
  ParsedFile,
  RawImport,
  RouteInfo,
  SymbolInfo,
  SymbolKind,
} from "../types.js";
import { parseWithTree } from "./wasm.js";

type SyntaxNode = Parser.SyntaxNode;

const HTTP_METHODS = new Set([
  "get",
  "post",
  "put",
  "patch",
  "delete",
  "options",
  "head",
  "all",
]);

const PRISMA_READ_OPS = new Set([
  "findMany",
  "findUnique",
  "findUniqueOrThrow",
  "findFirst",
  "findFirstOrThrow",
  "count",
  "aggregate",
  "groupBy",
]);

const PRISMA_WRITE_OPS = new Set([
  "create",
  "createMany",
  "update",
  "updateMany",
  "upsert",
  "delete",
  "deleteMany",
]);

const SQL_READ_RE = /\b(?:FROM|JOIN)\s+["`[]?([A-Za-z_][A-Za-z0-9_.]*)["`\]]?/gi;
const SQL_WRITE_RE =
  /\b(?:INSERT\s+INTO|UPDATE|DELETE\s+FROM|REPLACE\s+INTO)\s+["`[]?([A-Za-z_][A-Za-z0-9_.]*)["`\]]?/gi;
const SQL_STOPWORDS = new Set([
  "select",
  "where",
  "set",
  "values",
  "inner",
  "left",
  "right",
  "outer",
  "cross",
  "dual",
  "lateral",
  "unnest",
  "json",
  "each",
  "the",
  "this",
  "that",
  "local",
  "your",
  "any",
  "all",
  "one",
  "new",
  "our",
  "its",
  "file",
  "disk",
  "server",
]);

const SQL_STATEMENT_RE =
  /\b(?:SELECT\s+[\s\S]{1,120}?\s+FROM\s+|INSERT\s+INTO\s+|UPDATE\s+[A-Za-z_"`[][A-Za-z0-9_."`\]]*\s+SET\s+|DELETE\s+FROM\s+|REPLACE\s+INTO\s+|CREATE\s+TABLE\s+)/i;

export async function extractFile(
  filePath: string,
  language: LanguageId,
  source: string,
): Promise<ParsedFile> {
  const normalizedPath = filePath.replace(/\\/g, "/");
  const lines = source.length === 0 ? 0 : source.split(/\r?\n/).length;
  const hash = createHash("sha256").update(source).digest("hex").slice(0, 16);

  return parseWithTree(language, source, (root) => {
    const ctx: ExtractContext = {
      filePath: normalizedPath,
      language,
      symbols: [],
      imports: [],
      routes: [],
      queries: [],
      calls: new Set<string>(),
      seenRoutes: new Set<string>(),
      seenQueries: new Set<string>(),
    };

    switch (language) {
      case "ts":
      case "tsx":
      case "js":
      case "jsx":
        walkJsTs(root, ctx, false);
        extractNextAppRoutes(ctx);
        break;
      case "py":
        walkPython(root, ctx);
        break;
      case "go":
        walkGo(root, ctx);
        break;
      case "rs":
        walkRust(root, ctx);
        break;
    }

    return {
      path: normalizedPath,
      language,
      lines,
      symbols: ctx.symbols,
      imports: ctx.imports,
      routes: ctx.routes,
      queries: ctx.queries,
      calls: Array.from(ctx.calls),
      hash,
    };
  });
}

interface ExtractContext {
  filePath: string;
  language: LanguageId;
  symbols: SymbolInfo[];
  imports: RawImport[];
  routes: RouteInfo[];
  queries: DbQueryInfo[];
  calls: Set<string>;
  seenRoutes: Set<string>;
  seenQueries: Set<string>;
}

function addSymbol(
  ctx: ExtractContext,
  name: string | undefined | null,
  kind: SymbolKind,
  node: SyntaxNode,
  exported: boolean,
): void {
  if (!name || !name.trim()) return;
  ctx.symbols.push({
    name: name.trim(),
    kind,
    line: node.startPosition.row + 1,
    exported,
  });
}

function addRoute(ctx: ExtractContext, route: RouteInfo): void {
  const key = `${route.method.toUpperCase()} ${route.path}`;
  if (ctx.seenRoutes.has(key)) return;
  ctx.seenRoutes.add(key);
  ctx.routes.push({
    ...route,
    method: route.method.toUpperCase(),
  });
}

function addQuery(ctx: ExtractContext, query: DbQueryInfo): void {
  const cleaned = query.table.replace(/^public\./i, "").trim();
  if (!cleaned || cleaned.length < 2 || SQL_STOPWORDS.has(cleaned.toLowerCase())) {
    return;
  }
  const key = `${cleaned.toLowerCase()}:${query.operation}`;
  if (ctx.seenQueries.has(key)) return;
  ctx.seenQueries.add(key);
  ctx.queries.push({ ...query, table: cleaned });
}

function stripQuotes(text: string): string {
  const trimmed = text.trim();
  if (
    (trimmed.startsWith('"') && trimmed.endsWith('"')) ||
    (trimmed.startsWith("'") && trimmed.endsWith("'")) ||
    (trimmed.startsWith("`") && trimmed.endsWith("`"))
  ) {
    return trimmed.slice(1, -1);
  }
  return trimmed;
}

function extractSqlFromLiteral(
  ctx: ExtractContext,
  rawText: string,
  line: number,
  sourceTag: string,
): void {
  const text = stripQuotes(rawText);
  if (!SQL_STATEMENT_RE.test(text)) {
    return;
  }
  for (const match of text.matchAll(SQL_WRITE_RE)) {
    if (match[1]) {
      addQuery(ctx, { table: match[1], operation: "write", source: sourceTag, line });
    }
  }
  for (const match of text.matchAll(SQL_READ_RE)) {
    if (match[1]) {
      addQuery(ctx, { table: match[1], operation: "read", source: sourceTag, line });
    }
  }
}

function walkJsTs(node: SyntaxNode, ctx: ExtractContext, inExport: boolean): void {
  switch (node.type) {
    case "import_statement": {
      const srcNode = node.childForFieldName("source");
      if (srcNode) {
        const specifier = stripQuotes(srcNode.text);
        const symbols = collectJsImportNames(node);
        ctx.imports.push({
          specifier,
          symbols,
          line: node.startPosition.row + 1,
        });
      }
      return;
    }

    case "export_statement": {
      const srcNode = node.childForFieldName("source");
      if (srcNode) {
        ctx.imports.push({
          specifier: stripQuotes(srcNode.text),
          symbols: collectJsImportNames(node),
          line: node.startPosition.row + 1,
        });
      }
      for (const child of node.namedChildren) {
        walkJsTs(child, ctx, true);
      }
      return;
    }

    case "function_declaration":
    case "generator_function_declaration": {
      const nameNode = node.childForFieldName("name");
      addSymbol(ctx, nameNode?.text, "function", node, inExport);
      break;
    }

    case "class_declaration":
    case "abstract_class_declaration": {
      const nameNode = node.childForFieldName("name");
      addSymbol(ctx, nameNode?.text, "class", node, inExport);
      break;
    }

    case "interface_declaration": {
      const nameNode = node.childForFieldName("name");
      addSymbol(ctx, nameNode?.text, "interface", node, inExport);
      break;
    }

    case "type_alias_declaration": {
      const nameNode = node.childForFieldName("name");
      addSymbol(ctx, nameNode?.text, "type", node, inExport);
      break;
    }

    case "enum_declaration": {
      const nameNode = node.childForFieldName("name");
      addSymbol(ctx, nameNode?.text, "enum", node, inExport);
      break;
    }

    case "method_definition": {
      const nameNode = node.childForFieldName("name");
      if (nameNode && nameNode.text !== "constructor") {
        addSymbol(ctx, nameNode.text, "method", node, inExport);
      }
      break;
    }

    case "lexical_declaration":
    case "variable_declaration": {
      if (inExport) {
        for (const decl of node.namedChildren) {
          if (decl.type === "variable_declarator") {
            const nameNode = decl.childForFieldName("name");
            const valNode = decl.childForFieldName("value");
            const kind: SymbolKind =
              valNode &&
              (valNode.type === "arrow_function" || valNode.type === "function_expression")
                ? "function"
                : "const";
            if (nameNode?.type === "identifier") {
              addSymbol(ctx, nameNode.text, kind, decl, true);
            }
          }
        }
      }
      break;
    }

    case "call_expression": {
      inspectJsCall(node, ctx);
      break;
    }

    case "string":
    case "template_string": {
      extractSqlFromLiteral(ctx, node.text, node.startPosition.row + 1, "sql");
      break;
    }
  }

  for (const child of node.namedChildren) {
    walkJsTs(child, ctx, false);
  }
}

function collectJsImportNames(node: SyntaxNode): string[] {
  const out: string[] = [];
  const visit = (n: SyntaxNode) => {
    if (n.type === "import_specifier" || n.type === "export_specifier") {
      const name = n.childForFieldName("name");
      if (name) out.push(name.text);
      return;
    }
    if (n.type === "identifier" && n.parent?.type === "import_clause") {
      out.push(n.text);
      return;
    }
    if (n.type === "namespace_import") {
      const id = n.namedChildren.find((c) => c.type === "identifier");
      if (id) out.push(`* as ${id.text}`);
      return;
    }
    for (const c of n.namedChildren) visit(c);
  };
  visit(node);
  return out;
}

function inspectJsCall(node: SyntaxNode, ctx: ExtractContext): void {
  const fnNode = node.childForFieldName("function");
  const argsNode = node.childForFieldName("arguments");
  if (!fnNode || !argsNode) return;

  const args = argsNode.namedChildren;
  const line = node.startPosition.row + 1;

  // CommonJS require("...") and dynamic import("...").
  if ((fnNode.type === "identifier" && fnNode.text === "require") || fnNode.type === "import") {
    const first = args[0];
    if (first && (first.type === "string" || first.type === "template_string")) {
      ctx.imports.push({ specifier: stripQuotes(first.text), symbols: [], line });
    }
    return;
  }

  if (fnNode.type === "identifier") {
    ctx.calls.add(fnNode.text);
  } else if (fnNode.type === "member_expression") {
    const prop = fnNode.childForFieldName("property")?.text ?? "";
    const obj = fnNode.childForFieldName("object");
    if (prop) ctx.calls.add(prop);

    const methodLower = prop.toLowerCase();
    const firstArg = args[0];

    // Express / Hono / Fastify / Koa route definitions: app.get("/api/users", handler)
    if (
      (HTTP_METHODS.has(methodLower) || methodLower === "route") &&
      firstArg &&
      (firstArg.type === "string" || firstArg.type === "template_string")
    ) {
      const routePath = stripQuotes(firstArg.text);
      const objName = obj?.text.toLowerCase() ?? "";
      const looksLikeRouter =
        routePath.startsWith("/") &&
        (objName.includes("app") ||
          objName.includes("router") ||
          objName.includes("route") ||
          objName.includes("server") ||
          objName.includes("api") ||
          objName.includes("hono") ||
          objName.includes("fastify") ||
          objName.length <= 4);
      if (looksLikeRouter) {
        const handlerArg = args[args.length - 1];
        const handler =
          handlerArg &&
          (handlerArg.type === "identifier" || handlerArg.type === "member_expression")
            ? handlerArg.text
            : undefined;
        addRoute(ctx, {
          method: methodLower === "route" ? "ANY" : methodLower.toUpperCase(),
          path: routePath,
          handler,
          line,
        });
      }
    }

    // Prisma ORM: prisma.user.findMany(...)
    if (obj?.type === "member_expression") {
      const rootName = obj.childForFieldName("object")?.text.toLowerCase() ?? "";
      const modelName = obj.childForFieldName("property")?.text ?? "";
      if (
        (rootName.includes("prisma") || rootName === "tx" || rootName === "db") &&
        modelName &&
        (PRISMA_READ_OPS.has(prop) || PRISMA_WRITE_OPS.has(prop))
      ) {
        addQuery(ctx, {
          table: modelName,
          operation: PRISMA_WRITE_OPS.has(prop) ? "write" : "read",
          source: "prisma",
          line,
        });
      }
    }

    // Drizzle / Knex style: db.from(users), db.insert(orders), db.update(orders), knex("orders")
    if (
      (methodLower === "from" ||
        methodLower === "into" ||
        methodLower === "insert" ||
        methodLower === "update" ||
        methodLower === "table") &&
      firstArg
    ) {
      const tbl =
        firstArg.type === "string"
          ? stripQuotes(firstArg.text)
          : firstArg.type === "identifier"
            ? firstArg.text
            : "";
      const objText = obj?.text.toLowerCase() ?? "";
      if (
        tbl &&
        (objText.includes("db") ||
          objText.includes("knex") ||
          objText.includes("sql") ||
          objText.includes("select") ||
          objText.includes("query"))
      ) {
        addQuery(ctx, {
          table: tbl,
          operation: methodLower === "from" || methodLower === "table" ? "read" : "write",
          source: "orm",
          line,
        });
      }
    }
  }
}

function extractNextAppRoutes(ctx: ExtractContext): void {
  const match = ctx.filePath.match(/(?:^|\/)app\/(.+)\/route\.(?:ts|tsx|js|jsx)$/);
  if (!match?.[1]) return;
  const routePath = "/" + match[1].replace(/\/\([^)]+\)/g, "");
  for (const sym of ctx.symbols) {
    if (sym.exported && HTTP_METHODS.has(sym.name.toLowerCase())) {
      addRoute(ctx, {
        method: sym.name.toUpperCase(),
        path: routePath,
        handler: sym.name,
        line: sym.line,
      });
    }
  }
}

function walkPython(node: SyntaxNode, ctx: ExtractContext): void {
  switch (node.type) {
    case "import_statement": {
      for (const child of node.namedChildren) {
        if (child.type === "dotted_name") {
          ctx.imports.push({
            specifier: child.text,
            symbols: [],
            line: node.startPosition.row + 1,
          });
        } else if (child.type === "aliased_import") {
          const name = child.childForFieldName("name");
          if (name) {
            ctx.imports.push({
              specifier: name.text,
              symbols: [],
              line: node.startPosition.row + 1,
            });
          }
        }
      }
      return;
    }

    case "import_from_statement": {
      const modNode = node.childForFieldName("module_name");
      const specifier = modNode?.text ?? "";
      const symbols: string[] = [];
      for (const child of node.namedChildren) {
        if (child === modNode) continue;
        if (child.type === "dotted_name" || child.type === "identifier") {
          symbols.push(child.text);
        } else if (child.type === "aliased_import") {
          const name = child.childForFieldName("name");
          if (name) symbols.push(name.text);
        }
      }
      if (specifier) {
        ctx.imports.push({
          specifier,
          symbols,
          line: node.startPosition.row + 1,
        });
      }
      return;
    }

    case "decorated_definition": {
      const def = node.childForFieldName("definition");
      const defName = def?.childForFieldName("name")?.text;
      for (const child of node.namedChildren) {
        if (child.type === "decorator") {
          inspectPythonDecorator(child, defName, ctx);
        }
      }
      if (def) walkPython(def, ctx);
      return;
    }

    case "function_definition": {
      const name = node.childForFieldName("name")?.text;
      addSymbol(ctx, name, "function", node, Boolean(name && !name.startsWith("_")));
      break;
    }

    case "class_definition": {
      const name = node.childForFieldName("name")?.text;
      addSymbol(ctx, name, "class", node, Boolean(name && !name.startsWith("_")));
      break;
    }

    case "call": {
      inspectPythonCall(node, ctx);
      break;
    }

    case "string": {
      extractSqlFromLiteral(ctx, node.text, node.startPosition.row + 1, "sql");
      break;
    }
  }

  for (const child of node.namedChildren) {
    walkPython(child, ctx);
  }
}

function inspectPythonDecorator(
  dec: SyntaxNode,
  handlerName: string | undefined,
  ctx: ExtractContext,
): void {
  const call = dec.namedChildren.find((c) => c.type === "call");
  if (!call) return;
  const fnNode = call.childForFieldName("function");
  const argsNode = call.childForFieldName("arguments");
  if (!fnNode || fnNode.type !== "attribute" || !argsNode) return;

  const attr = fnNode.childForFieldName("attribute")?.text.toLowerCase() ?? "";
  const firstArg = argsNode.namedChildren[0];
  if (!firstArg || firstArg.type !== "string") return;

  const routePath = stripQuotes(firstArg.text);
  if (!routePath.startsWith("/")) return;

  if (HTTP_METHODS.has(attr) || attr === "route" || attr === "api_route") {
    let method = attr === "route" || attr === "api_route" ? "GET" : attr.toUpperCase();
    const methodsKw = argsNode.namedChildren.find(
      (a) => a.type === "keyword_argument" && a.childForFieldName("name")?.text === "methods",
    );
    if (methodsKw) {
      const m = methodsKw.text.match(/["'](GET|POST|PUT|PATCH|DELETE)["']/i);
      if (m?.[1]) method = m[1].toUpperCase();
    }
    addRoute(ctx, {
      method,
      path: routePath,
      handler: handlerName,
      line: dec.startPosition.row + 1,
    });
  }
}

function inspectPythonCall(node: SyntaxNode, ctx: ExtractContext): void {
  const fnNode = node.childForFieldName("function");
  const argsNode = node.childForFieldName("arguments");
  if (!fnNode) return;
  const line = node.startPosition.row + 1;

  if (fnNode.type === "identifier") {
    ctx.calls.add(fnNode.text);
    if (
      (fnNode.text === "select" || fnNode.text === "insert" || fnNode.text === "update") &&
      argsNode?.namedChildren[0]?.type === "identifier"
    ) {
      addQuery(ctx, {
        table: argsNode.namedChildren[0].text,
        operation: fnNode.text === "select" ? "read" : "write",
        source: "sqlalchemy",
        line,
      });
    }
  } else if (fnNode.type === "attribute") {
    const attr = fnNode.childForFieldName("attribute")?.text ?? "";
    if (attr) ctx.calls.add(attr);
    if (attr === "query" && argsNode?.namedChildren[0]?.type === "identifier") {
      addQuery(ctx, {
        table: argsNode.namedChildren[0].text,
        operation: "read",
        source: "sqlalchemy",
        line,
      });
    }
  }
}

function walkGo(node: SyntaxNode, ctx: ExtractContext): void {
  switch (node.type) {
    case "import_spec": {
      const pathNode = node.childForFieldName("path");
      if (pathNode) {
        ctx.imports.push({
          specifier: stripQuotes(pathNode.text),
          symbols: [],
          line: node.startPosition.row + 1,
        });
      }
      return;
    }

    case "function_declaration": {
      const name = node.childForFieldName("name")?.text;
      addSymbol(ctx, name, "function", node, isGoExported(name));
      break;
    }

    case "method_declaration": {
      const name = node.childForFieldName("name")?.text;
      addSymbol(ctx, name, "method", node, isGoExported(name));
      break;
    }

    case "type_spec": {
      const name = node.childForFieldName("name")?.text;
      const typeNode = node.childForFieldName("type");
      const kind: SymbolKind =
        typeNode?.type === "struct_type"
          ? "struct"
          : typeNode?.type === "interface_type"
            ? "interface"
            : "type";
      addSymbol(ctx, name, kind, node, isGoExported(name));
      break;
    }

    case "call_expression": {
      inspectGoCall(node, ctx);
      break;
    }

    case "interpreted_string_literal":
    case "raw_string_literal": {
      extractSqlFromLiteral(ctx, node.text, node.startPosition.row + 1, "sql");
      break;
    }
  }

  for (const child of node.namedChildren) {
    walkGo(child, ctx);
  }
}

function isGoExported(name: string | undefined): boolean {
  return Boolean(name && /^[A-Z]/.test(name));
}

function inspectGoCall(node: SyntaxNode, ctx: ExtractContext): void {
  const fnNode = node.childForFieldName("function");
  const argsNode = node.childForFieldName("arguments");
  if (!fnNode || !argsNode) return;
  const line = node.startPosition.row + 1;

  if (fnNode.type === "identifier") {
    ctx.calls.add(fnNode.text);
  } else if (fnNode.type === "selector_expression") {
    const field = fnNode.childForFieldName("field")?.text ?? "";
    if (field) ctx.calls.add(field);
    const fieldLower = field.toLowerCase();
    const args = argsNode.namedChildren;
    const first = args[0];
    if (
      first &&
      (first.type === "interpreted_string_literal" || first.type === "raw_string_literal")
    ) {
      const routePath = stripQuotes(first.text);
      if (
        routePath.startsWith("/") &&
        (HTTP_METHODS.has(fieldLower) || fieldLower === "handlefunc" || fieldLower === "handle")
      ) {
        const handler = args[1]?.text;
        addRoute(ctx, {
          method: HTTP_METHODS.has(fieldLower) ? fieldLower.toUpperCase() : "ANY",
          path: routePath,
          handler,
          line,
        });
      }
    }
  }
}

function walkRust(node: SyntaxNode, ctx: ExtractContext): void {
  switch (node.type) {
    case "use_declaration": {
      const arg = node.childForFieldName("argument");
      if (arg) {
        ctx.imports.push({
          specifier: arg.text.replace(/\s+/g, ""),
          symbols: [],
          line: node.startPosition.row + 1,
        });
      }
      return;
    }

    case "mod_item": {
      // External module declarations (`mod foo;`) create a file dependency edge.
      const hasBody = node.namedChildren.some((c) => c.type === "declaration_list");
      const name = node.childForFieldName("name")?.text;
      if (!hasBody && name) {
        ctx.imports.push({
          specifier: `./${name}`,
          symbols: [name],
          line: node.startPosition.row + 1,
        });
      }
      break;
    }

    case "function_item": {
      const name = node.childForFieldName("name")?.text;
      const exported = hasRustPub(node);
      addSymbol(ctx, name, "function", node, exported);
      inspectRustRouteAttributes(node, name, ctx);
      break;
    }

    case "struct_item": {
      const name = node.childForFieldName("name")?.text;
      addSymbol(ctx, name, "struct", node, hasRustPub(node));
      break;
    }

    case "enum_item": {
      const name = node.childForFieldName("name")?.text;
      addSymbol(ctx, name, "enum", node, hasRustPub(node));
      break;
    }

    case "trait_item": {
      const name = node.childForFieldName("name")?.text;
      addSymbol(ctx, name, "trait", node, hasRustPub(node));
      break;
    }

    case "type_item": {
      const name = node.childForFieldName("name")?.text;
      addSymbol(ctx, name, "type", node, hasRustPub(node));
      break;
    }

    case "call_expression": {
      inspectRustCall(node, ctx);
      break;
    }

    case "string_literal":
    case "raw_string_literal": {
      extractSqlFromLiteral(ctx, node.text, node.startPosition.row + 1, "sql");
      break;
    }
  }

  for (const child of node.namedChildren) {
    walkRust(child, ctx);
  }
}

function hasRustPub(node: SyntaxNode): boolean {
  return node.namedChildren.some((c) => c.type === "visibility_modifier");
}

function inspectRustRouteAttributes(
  fnNode: SyntaxNode,
  handlerName: string | undefined,
  ctx: ExtractContext,
): void {
  let prev = fnNode.previousNamedSibling;
  while (prev && prev.type === "attribute_item") {
    const match = prev.text.match(/#\[\s*(get|post|put|patch|delete)\s*\(\s*"([^"]+)"/i);
    if (match?.[1] && match[2]) {
      addRoute(ctx, {
        method: match[1].toUpperCase(),
        path: match[2],
        handler: handlerName,
        line: prev.startPosition.row + 1,
      });
    }
    prev = prev.previousNamedSibling;
  }
}

function inspectRustCall(node: SyntaxNode, ctx: ExtractContext): void {
  const fnNode = node.childForFieldName("function");
  const argsNode = node.childForFieldName("arguments");
  if (!fnNode || !argsNode) return;
  const line = node.startPosition.row + 1;
  const args = argsNode.namedChildren;

  if (fnNode.type === "identifier") {
    ctx.calls.add(fnNode.text);
  } else if (fnNode.type === "field_expression") {
    const field = fnNode.childForFieldName("field")?.text ?? "";
    if (field) ctx.calls.add(field);
    // Axum: .route("/api/traces", get(api_list_traces))
    if (field === "route" && args[0]?.type === "string_literal") {
      const routePath = stripQuotes(args[0].text);
      if (routePath.startsWith("/")) {
        const handlerArg = args[1]?.text ?? "";
        const m = handlerArg.match(/\b(get|post|put|patch|delete)\s*\(\s*([A-Za-z0-9_:]+)\s*\)/i);
        addRoute(ctx, {
          method: m?.[1]?.toUpperCase() ?? "ANY",
          path: routePath,
          handler: m?.[2],
          line,
        });
      }
    }
  } else if (fnNode.type === "scoped_identifier") {
    const text = fnNode.text;
    // redb::TableDefinition::new("traces")
    if (text.includes("TableDefinition") && text.endsWith("::new") && args[0]?.type === "string_literal") {
      addQuery(ctx, {
        table: stripQuotes(args[0].text),
        operation: "query",
        source: "redb",
        line,
      });
    }
  }
}
