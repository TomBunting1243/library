import ts from 'typescript';

/** Share repeated literal values after bundling; property names and directives keep their syntax. */
export function shareBundleStrings(source) {
  const ast = ts.createSourceFile('bundle.js', source, ts.ScriptTarget.Latest, true, ts.ScriptKind.JS);
  const groups = new Map(), identifiers = new Set();
  const visit = node => {
    if (ts.isIdentifier(node)) identifiers.add(node.text);
    if (ts.isStringLiteral(node) && node.text.length >= 12 && node.parent.name !== node && node.parent.propertyName !== node && !ts.isExpressionStatement(node.parent)) {
      const nodes = groups.get(node.text) ?? [];
      nodes.push(node); groups.set(node.text, nodes);
    }
    ts.forEachChild(node, visit);
  };
  visit(ast);
  const replacements = [], declarations = [];
  let index = 0;
  for (const [value, nodes] of groups) {
    const literal = JSON.stringify(value);
    if ((literal.length - 6) * nodes.length - literal.length - 20 < 25) continue;
    let name;
    do {name = `__folioSharedText${index++}`;} while (identifiers.has(name));
    for (const node of nodes) replacements.push({start: node.getStart(ast), end: node.end, text: ` ${name} `});
    declarations.push(`${name}=${literal}`);
  }
  if (!declarations.length) return source;
  // Inserting before a directive would silently remove its strict-mode semantics.
  let insertion = 0;
  for (const statement of ast.statements) {
    if (!ts.isExpressionStatement(statement) || !ts.isStringLiteral(statement.expression)) break;
    insertion = statement.end;
  }
  replacements.push({start: insertion, end: insertion, text: `\nconst ${declarations.join(',')};\n`});
  let result = source;
  for (const patch of replacements.sort((a, b) => b.start - a.start)) result = result.slice(0, patch.start) + patch.text + result.slice(patch.end);
  return result;
}
