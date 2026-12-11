import test from "node:test";
import assert from "node:assert/strict";
import { readdir, readFile, mkdir, writeFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import ts from "typescript";

type Layer = { route?: { path: string; methods: Record<string, boolean> }; handle?: Tree; match?: (value: string) => boolean; path?: string };
type Tree = { stack: Layer[] };
type Endpoint = { method: string; path: string };
const root = fileURLToPath(new URL("../", import.meta.url));
async function sources(folder: string): Promise<string[]> {
  return (await Promise.all((await readdir(folder, { withFileTypes: true })).map(entry => {
    const name = path.join(folder, entry.name);
    return entry.isDirectory() ? sources(name) : /\.(tsx?|mjs)$/.test(name) && !name.includes(".test.") ? [name] : [];
  }))).flat();
}
test("mobile API references correspond to mounted routes and HTTP methods", async () => {
  const prefixes = new Set([""]);
  for (const file of await sources(path.join(root, "src"))) {
    const text = await readFile(file, "utf8");
    for (const match of text.matchAll(/\.use\(\s*["']([^"']+)["']/g)) prefixes.add(match[1]!);
  }
  const tree = (await import("../src/routes/index.js")).routes as unknown as Tree;
  const endpoints: Endpoint[] = [];
  function walk(current: Tree, prefix: string) {
    for (const layer of current.stack) if (layer.route)
      for (const method of Object.keys(layer.route.methods)) endpoints.push({ method: method.toUpperCase(),
        path: (prefix + layer.route.path).replace(/\/+$/, "") || "/" });
    for (const layer of current.stack) if (layer.handle?.stack && layer.match) {
      let found = false;
      for (const candidate of prefixes) {
        const concrete = candidate.replace(/:[A-Za-z]+/g, "00000000-0000-4000-8000-000000000001");
        if (layer.match(concrete || "/") && (layer.path === concrete || (!candidate && layer.path === ""))) {
          walk(layer.handle, prefix + candidate);
          found = true;
          break;
        }
      }
      assert.ok(found, `Unknown API mount below ${prefix}`);
    }
  }
  walk(tree, "");
  const families = new Set(endpoints.map(e => e.path.split("/")[1]));
  const references: Array<{ file: string; line: number; path: string; methods: string[] }> = [];
  const files = (await Promise.all(["mobileapp/src", "mobileapp/app", "shared"].map(f => sources(path.join(root, "..", f))))).flat();
  for (const file of files) {
    const source = ts.createSourceFile(file, await readFile(file, "utf8"), ts.ScriptTarget.Latest, true,
      file.endsWith(".tsx") ? ts.ScriptKind.TSX : ts.ScriptKind.TS);
    function values(node: ts.Node, seen = new Set<string>()): string[] {
      if (ts.isStringLiteral(node) || ts.isNoSubstitutionTemplateLiteral(node)) return [node.text];
      if (ts.isParenthesizedExpression(node)) return values(node.expression, seen);
      if (ts.isConditionalExpression(node)) return [...values(node.whenTrue, seen), ...values(node.whenFalse, seen)];
      if (ts.isIdentifier(node) && !seen.has(node.text)) {
        let declaration: ts.VariableDeclaration | undefined;
        function find(candidate: ts.Node) {
          if (ts.isVariableDeclaration(candidate) && candidate.name.getText(source) === node.getText(source) &&
              candidate.initializer && candidate.pos < node.pos && (!declaration || candidate.pos > declaration.pos)) declaration = candidate;
          ts.forEachChild(candidate, find);
        }
        find(source);
        if (declaration?.initializer) return values(declaration.initializer, new Set([...seen, node.text]));
      }
      if (ts.isBinaryExpression(node) && [ts.SyntaxKind.PlusToken, ts.SyntaxKind.PlusEqualsToken].includes(node.operatorToken.kind)) {
        const left = values(node.left, seen), right = values(node.right, seen);
        return left.flatMap(a => right.map(b => a + b)).slice(0, 40);
      }
      if (ts.isTemplateExpression(node)) {
        let result = [node.head.text];
        for (const span of node.templateSpans) {
          const substitutions = values(span.expression, seen);
          result = result.flatMap(a => (substitutions.length ? substitutions : [":value"]).map(b => a + b + span.literal.text)).slice(0, 40);
        }
        return result;
      }
      return [":value"];
    }
    function inspect(node: ts.Node) {
      const joined = ts.isBinaryExpression(node) && [ts.SyntaxKind.PlusToken, ts.SyntaxKind.PlusEqualsToken].includes(node.operatorToken.kind);
      const literal = ts.isStringLiteral(node) || ts.isNoSubstitutionTemplateLiteral(node) || ts.isTemplateExpression(node);
      const fragment = node.parent && ts.isBinaryExpression(node.parent) && [ts.SyntaxKind.PlusToken, ts.SyntaxKind.PlusEqualsToken].includes(node.parent.operatorToken.kind);
      const candidates = (joined || literal) && !fragment ? values(node) : [];
      for (const value of candidates) {
      const url = value.split(/[?#]/)[0]!.replace(/\/+$/, "") || "/";
      let call = node.parent;
      while (call && !ts.isCallExpression(call) && !ts.isStatement(call)) call = call.parent;
      const directCall = call && ts.isCallExpression(call) &&
        /^(api|useApiData|useData|useStockData|useDeliveryData|useFinanceData|useOrganization)$/.test(call.expression.getText(source)) &&
        call.arguments[0] && node.pos >= call.arguments[0].pos && node.end <= call.arguments[0].end;
      const pathProperty = node.parent && ts.isPropertyAssignment(node.parent) && node.parent.name.getText(source) === "path";
      if (value.startsWith("/") && (families.has(url.split("/")[1]) || directCall || pathProperty)) {
        let parent = node.parent;
        const methods: string[] = [];
        while (parent && !ts.isCallExpression(parent) && !ts.isStatement(parent)) parent = parent.parent;
        if (parent && ts.isCallExpression(parent)) {
          const name = parent.expression.getText(source);
          if (/^(api|useApiData|useData|useStockData|useDeliveryData|useFinanceData|useOrganization)$/.test(name)) {
            const options = parent.arguments[1];
            if (name !== "api" || !options) methods.push("GET");
            else if (ts.isObjectLiteralExpression(options)) {
              const method = options.properties.find(p => ts.isPropertyAssignment(p) && p.name.getText(source) === "method");
              if (!method) methods.push("GET");
              else if (ts.isPropertyAssignment(method)) {
                const text = method.initializer.getText(source);
                methods.push(...[...text.matchAll(/["'](GET|POST|PATCH|PUT|DELETE)["']/g)].map(m => m[1]!));
              }
            }
          }
        }
        references.push({ file: path.relative(path.dirname(root), file).replaceAll("\\", "/"),
          line: source.getLineAndCharacterOfPosition(node.getStart()).line + 1, path: url, methods });
      }
      }
      ts.forEachChild(node, inspect);
    }
    inspect(source);
  }
  function matches(reference: typeof references[number], endpoint: Endpoint) {
    if (reference.methods.length && !reference.methods.includes(endpoint.method)) return false;
    const left = reference.path.split("/"), right = endpoint.path.split("/");
    return left.length === right.length && left.every((part, index) => part === ":value" || part === right[index] ||
      (right[index]?.startsWith(":") && /^[a-f0-9-]{36}$/i.test(part)));
  }
  const missing = references.filter(reference => !endpoints.some(endpoint => matches(reference, endpoint)));
  const output = path.join(root, "../.local-preserved/mobile-api-contracts");
  await mkdir(output, { recursive: true });
  await writeFile(path.join(output, "routes.json"), JSON.stringify({ endpoints, references, missing }, null, 2));
  assert.ok(endpoints.length > 100 && references.length > 60, "Inventory must cover real API and mobile modules");
  assert.deepEqual(missing, [], "Mobile references a route or method absent from the mounted API");
  console.log(JSON.stringify({ apiEndpoints: endpoints.length, mobileReferences: references.length, sourceFiles: files.length }));
});
