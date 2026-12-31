const fs = require('node:fs');
const path = require('node:path');
const tm = require('vscode-textmate');
const onig = require('vscode-oniguruma');

const types = ['variable','function','type','parameter','keyword','number','string',
    'comment','operator','decorator','property','escape','label'];
const rules = [
    [/^storage\.type\.(annotation|generic)/,'decorator'],
    [/^support\.(class|type)/,'type'],
    [/^(support\.function|entity\.name\.function)/,'function'],
    [/^variable\.parameter/,'parameter'], [/^entity\.name\.variable/,'property'],
    [/^variable/,'variable'], [/^keyword\.operator/,'operator'],
    [/^(keyword|constant\.language)/,'keyword'], [/^constant\.numeric/,'number'],
    [/character\.escape/,'escape'], [/^string\.tag/,'label'],
    [/^(string|punctuation\.definition\.string)/,'string'],
    [/^(comment|punctuation\..*comment)/,'comment']
];

async function loadGrammar() {
    const wasm = fs.readFileSync(path.join(__dirname, 'onig.wasm'));
    await onig.loadWASM(wasm.buffer.slice(wasm.byteOffset, wasm.byteOffset + wasm.byteLength));
    const registry = new tm.Registry({
        onigLib: Promise.resolve({
            createOnigScanner: sources => new onig.OnigScanner(sources),
            createOnigString: str => new onig.OnigString(str)
        }),
        loadGrammar: async scope => scope === 'source.lua'
            ? tm.parseRawGrammar(fs.readFileSync(path.join(__dirname,'lua.json'),'utf8'),'lua.json') : null
    });
    return registry.loadGrammar('source.lua');
}

function classify(scopes) {
    for (let i = scopes.length - 1; i >= 0; i--) {
        const match = rules.find(([pattern]) => pattern.test(scopes[i]));
        if (match) return types.indexOf(match[1]);
    }
    return -1;
}

// LuaHelper lexer columns count code points. TextMate and LSP use UTF-16 units.
function column(line, col) {
    return /[\uD800-\uDBFF]/.test(line) ? Array.from(line).slice(0,col).join('').length : col;
}

// Keep lexical state across edits, including the context of multiline strings.
const caches = new WeakMap();
function encode(grammar, text, groups, doc) {
    const cache = caches.get(doc) || [];
    caches.set(doc,cache);
    const lines = text.split(/\r?\n/);
    const overlay = new Map();
    for (const group of groups || []) {
        for (const {start,end} of group.ranges || []) {
            const line = lines[start.line];
            if (!line || start.line !== end.line || group.annotatorType > 2) continue;
            const a = column(line,start.character), b = column(line,end.character);
            if (b <= a || b > line.length || !/^[\p{L}\p{N}_]+$/u.test(line.slice(a,b))) continue;
            if (!overlay.has(start.line)) overlay.set(start.line,[]);
            overlay.get(start.line).push([a,b,group.annotatorType,1]);
        }
    }
    const data = [];
    let stack = tm.INITIAL, prevLine = 0, prevStart = 0;
    for (let i = 0; i < lines.length; i++) {
        const line = lines[i], tokens = overlay.get(i) || [];
        let entry = cache[i];
        if (!entry || entry.line !== line || !entry.before.equals(stack)) {
            const lex = grammar.tokenizeLine(line,stack,100);
            entry = {line,before:stack,after:lex.ruleStack,tokens:[]};
            for (const t of lex.tokens) {
                const type = classify(t.scopes);
                if (type >= 0) entry.tokens.push([t.startIndex,Math.min(line.length,t.endIndex),type,0]);
            }
            cache[i] = entry;
        }
        stack = entry.after;
        for (const token of entry.tokens) tokens.push(token);
        tokens.sort((a,b) => a[0]-b[0] || b[3]-a[3]);
        let end = 0;
        for (const [a,b,type,global] of tokens) {
            if (a < end || b <= a) continue;
            data.push(i-prevLine, i === prevLine ? a-prevStart : a, b-a, type, global);
            prevLine = i;
            prevStart = a;
            end = b;
        }
    }
    cache.length = lines.length;
    return {data};
}
module.exports = {types, loadGrammar, encode};
