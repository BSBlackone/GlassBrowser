// A uBlock Origin scriptlet-könyvtára (json-prune, trusted-replace-xhr-response, set-constant …)
// adblock-rust erőforrásokká alakítva. A Brave böngésző ezeket is betölti (ezekkel futnak a uBO/Brave
// listák YouTube-hirdetés elleni +js(...) szabályai), de a Brave NYILVÁNOS resources.json-jában nincsenek
// benne – ezért a uBO forrásából magunk állítjuk elő őket.
//
// FONTOS: a letöltött kódot NEM futtatjuk Node-ban. Csak szövegként, az acorn elemzővel olvassuk ki
// belőle a függvényeket és a registerScriptlet(...) leírókat; a függvények szövege a weboldalakba kerül
// (ugyanúgy, mint a Brave-ben / uBO-ban).
'use strict';
const acorn = require('acorn');

const JS_BASE = 'https://raw.githubusercontent.com/gorhill/uBlock/master/src/js/';

// egyszerű literál kiértékelése az AST-ből (string, szám, bool, tömb, objektum, azonosító neve)
function lit(n) {
  if (!n) return undefined;
  switch (n.type) {
    case 'Literal': return n.value;
    case 'TemplateLiteral': return n.expressions.length ? undefined : n.quasis.map(q => q.value.cooked).join('');
    case 'ArrayExpression': return n.elements.map(lit);
    case 'Identifier': return { ident: n.name };
    case 'ObjectExpression': {
      const o = {};
      for (const p of n.properties) if (p.type === 'Property') o[p.key.name || p.key.value] = lit(p.value);
      return o;
    }
    case 'UnaryExpression': if (n.operator === '!' && n.argument.type === 'Literal') return !n.argument.value; return undefined;
    default: return undefined;
  }
}

// a scriptlets.js-ből kiindulva letöltjük az importált modulokat (a ../ hivatkozásokat is: az
// ArglistParser / JSONPath osztályok a uBO fő kódjából jönnek)
async function fetchAll(fetchText) {
  const files = new Map();
  const queue = ['resources/scriptlets.js'];
  while (queue.length) {
    const f = queue.shift();
    if (files.has(f) || !/^(resources\/)?[\w.-]+\.js$/.test(f)) continue;
    const t = await fetchText(JS_BASE + f);
    if (t == null) throw new Error('uBO forrás hiányzik: ' + f);
    files.set(f, t);
    const dir = f.includes('/') ? 'resources/' : '';
    for (const m of t.matchAll(/(?:from|import)\s+'(\.\.?\/[\w.-]+\.js)'/g)) {
      const rel = m[1];
      if (rel.startsWith('./')) queue.push(dir + rel.slice(2));
      else if (dir) queue.push(rel.slice(3)); // ../x.js a resources mappából
    }
  }
  return files;
}

function convert(files) {
  const fns = new Map(); // függvény-/osztálynév -> forrásszöveg
  const alias = new Map(); // helyi név -> eredeti név (import … as …, const A = B)
  const regs = [];
  const addReg = (fnName, d) => { if (fnName && d && typeof d.name === 'string') regs.push({ fn: fnName, d }); };
  for (const [, src] of files) {
    let ast;
    try { ast = acorn.parse(src, { ecmaVersion: 'latest', sourceType: 'module' }); } catch { continue; }
    for (let node of ast.body) {
      if (node.type === 'ImportDeclaration') {
        for (const sp of node.specifiers) if (sp.type === 'ImportSpecifier' && sp.imported.name !== sp.local.name) alias.set(sp.local.name, sp.imported.name);
        continue;
      }
      if (node.type === 'ExportNamedDeclaration' && node.declaration) node = node.declaration;
      if ((node.type === 'FunctionDeclaration' || node.type === 'ClassDeclaration') && node.id) fns.set(node.id.name, src.slice(node.start, node.end));
      if (node.type === 'VariableDeclaration') {
        for (const d of node.declarations) if (d.id.type === 'Identifier' && d.init && d.init.type === 'Identifier') alias.set(d.id.name, d.init.name);
      }
      if (node.type !== 'ExpressionStatement' || node.expression.type !== 'CallExpression') continue;
      const c = node.expression, cal = c.callee;
      // registerScriptlet(fn, { name, … })
      if (cal.type === 'Identifier' && cal.name === 'registerScriptlet') {
        const [fnArg, detArg] = c.arguments;
        if (fnArg && fnArg.type === 'Identifier') addReg(fnArg.name, lit(detArg));
      }
      // builtinScriptlets.push({ name, fn, … })
      if (cal.type === 'MemberExpression' && cal.object.name === 'builtinScriptlets' && cal.property.name === 'push') {
        for (const a of c.arguments) { const d = lit(a); if (d && d.fn && d.fn.ident) addReg(d.fn.ident, d); }
      }
    }
  }
  const resolve = n => { for (let i = 0; i < 5 && !fns.has(n) && alias.has(n); i++) n = alias.get(n); return n; };
  const nameOfFn = new Map(regs.map(r => [r.fn, r.d.name]));
  const out = [];
  for (const { fn, d } of regs) {
    const code = fns.get(resolve(fn));
    if (!code) continue;
    const deps = (d.dependencies || []).map(x => (x && x.ident) ? nameOfFn.get(x.ident) : x).filter(x => typeof x === 'string');
    const isFn = d.name.endsWith('.fn');
    out.push({
      name: d.name,
      aliases: (d.aliases || []).filter(a => typeof a === 'string'),
      kind: { mime: isFn ? 'fn/javascript' : 'application/javascript' },
      content: Buffer.from(code).toString('base64'),
      dependencies: deps,
      // a uBO „requiresTrust” = csak megbízható (Brave/uBO) listák használhatják – mint a Brave-ben
      ...(d.requiresTrust ? { permission: 1 } : {}),
    });
  }
  return out;
}

// a Brave erőforrásaihoz hozzáfűzzük a uBO scriptleteket (a már meglévő neveket nem írjuk felül)
function merge(braveRes, uboRes) {
  const res = Array.isArray(braveRes) ? braveRes.slice() : [];
  const taken = new Set();
  for (const r of res) { taken.add(r.name); (r.aliases || []).forEach(a => taken.add(a)); }
  for (const r of uboRes) {
    if (taken.has(r.name)) continue;
    r.aliases = r.aliases.filter(a => !taken.has(a));
    res.push(r); taken.add(r.name); r.aliases.forEach(a => taken.add(a));
  }
  return res;
}

async function uboScriptlets(fetchText) {
  return convert(await fetchAll(fetchText));
}

module.exports = { uboScriptlets, merge, convert };
