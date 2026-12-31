const {StreamMessageReader, StreamMessageWriter} = require('vscode-jsonrpc/node');
const {TextDocument} = require('vscode-languageserver-textdocument');
const {spawn,execFile} = require('node:child_process');
const path = require('node:path');
const {fileURLToPath,pathToFileURL} = require('node:url');
const {types,loadGrammar,encode} = require('./colors');
const runtime = (...parts) => path.join(__dirname,...parts);
const grammar = loadGrammar();
const preferences = new Map(process.argv.slice(2).map(arg => {
    const split = arg.indexOf('=');
    return [arg.slice(0,split),arg.slice(split+1)];
}));
const socket = preferences.get('lsp') === 'socket rpc'
    ? require('node:net').createConnection(7778,'127.0.0.1') : null;
const engine = socket || spawn(runtime('server','lualsp.exe'),
    ['-mode=1',preferences.get('lspserverLog') === 'true' ? '-logflag=1' : '-logflag=0'],
    {windowsHide:true,stdio:['pipe','pipe','inherit']});
const upstream = new StreamMessageWriter(socket || engine.stdin);
const downstream = new StreamMessageWriter(process.stdout);
const docs = new Map(), pending = new Map();
let initId, options, started, progressToken;
const progressId = 'luahelper-index';
function progress(kind,message) {
    if (progressToken == null) return;
    const value = {kind,message};
    if (kind === 'begin') value.title = 'LuaHelper';
    downstream.write(notify('$/progress',{token:progressToken,value}));
    if (kind === 'end') progressToken = null;
}
const reply = (id,result) => downstream.write({jsonrpc:'2.0',id,result});
const fail = (id,e) => downstream.write({jsonrpc:'2.0',id,error:{code:-32603,message:String(e)}});
const notify = (method,params) => ({jsonrpc:'2.0',method,params});
const log = message => downstream.write(notify('window/logMessage',{type:3,message}));

// Keep the persistent config as the baseline. Only explicit differences override it.
const formatFlags = [];
for (const [key,value] of preferences) {
    if (!key.startsWith('format.')) continue;
    const spec = require('../luahelper-vscode/package.json').contributes.configuration.properties['luahelper.'+key];
    if (!spec || String(spec.default) === value || value.startsWith('${setting:')) continue;
    const flag = key.slice(7).replaceAll('_','-');
    if (spec.type === 'boolean') formatFlags.push('--'+(value === 'true' ? '' : 'no-')+flag);
    else formatFlags.push('--'+flag+'='+value);
}

function format(id,doc,range) {
    const text = doc.getText(range), version = doc.version;
    const proc = execFile(runtime('server','win32','lua-format.exe'),
        ['-c',runtime('..','luafmt.config'),...formatFlags],{windowsHide:true,timeout:15000,maxBuffer:32*1024*1024},
        (error,stdout,stderr) => {
            if (version !== doc.version) return fail(id,"Document changed");
            if (error) return options.formatErrShow ? fail(id,stderr || error) : reply(id,[]);
            let newText = stdout.replace(/\r?\n/g,doc.getText().includes('\r\n')?'\r\n':'\n');
            if (!text.endsWith('\n')) newText = newText.replace(/\r?\n$/,'');
            if (!newText.trim() && text.trim()) return fail(id,'Empty formatter output');
            reply(id,newText === text ? [] : [{range:range ||
                {start:{line:0,character:0},end:doc.positionAt(text.length)},newText}]);
        });
    proc.stdin.on('error',()=>{});
    proc.stdin.end(text);
}

function applyPreferences(options,params) {
    for (const [key,value] of preferences) {
        if (value.startsWith('${setting:') || !Object.hasOwn(options,key)) continue;
        if (Array.isArray(options[key])) options[key] = value.split(';').filter(Boolean);
        else if (typeof options[key] === 'boolean') options[key] = value === 'true';
        else if (typeof options[key] === 'number') options[key] = Number(value);
        else options[key] = value;
    }
    options.Report = options.EnableReport;
    if (options.Rootdir && options.Rootdir !== './' && params.rootUri?.startsWith('file:')) {
        const original = params.rootUri;
        const dir = path.resolve(fileURLToPath(original),options.Rootdir);
        if (!require('node:fs').statSync(dir,{throwIfNoEntry:false})?.isDirectory())
            return log('LuaHelper 找不到设置的目录，沿用工作区根目录');
        params.rootUri = pathToFileURL(dir).href;
        params.rootPath = dir;
        for (const folder of params.workspaceFolders || []) {
            if (folder.uri === original) folder.uri = params.rootUri;
        }
    }
}

function regions(doc) {
    const stack = [], result = [];
    for (const [line,text] of doc.getText().split(/\r?\n/).entries()) {
        if (/^\s*--@region\b/.test(text)) stack.push(line);
        if (/^\s*--@endregion\b/.test(text) && stack.length)
            result.push({startLine:stack.pop(),endLine:line,kind:'region'});
    }
    return result.sort((a,b)=>a.startLine-b.startLine);
}

function annotationEnter(doc,position) {
    if (!position.line) return [];
    const previous = doc.getText({start:{line:position.line-1,character:0},end:position});
    if (!/^\s*---@(class|field|param|return)\b[^\n]*\n[ \t]*$/.test(previous)) return [];
    return [{range:{start:position,end:position},newText:'---@'}];
}

function fromEditor(msg) {
    const {method,id,params:p} = msg;
    const file = p?.textDocument, doc = docs.get(file?.uri);
    switch (method) {
    case 'initialize':
        initId = id;
        started = Date.now();
        progressToken = p.workDoneToken;
        progress('begin','正在分析 Lua 工作区');
        options = p.initializationOptions ||= {};
        applyPreferences(options,p);
        break;
    case 'initialized':
        if (options.showCostTime) log('LuaHelper 启动耗时 '+(Date.now()-started)+' ms');
        if (options.showOnline) {
            const refresh = () => upstream.write({...notify('luahelper/getOnlineReq',{Req:0}),id:'luahelper-online'});
            refresh();
            setInterval(refresh,60000).unref();
        }
        upstream.write(msg);
        return upstream.write(notify('workspace/didChangeConfiguration',{settings:{
            luahelper:{base:options,Warn:options}, files:{associations:options.FileAssociationsConfig || {}}
        }}));
    case 'workspace/didChangeConfiguration':
        if (!p.settings?.luahelper) return;
        break;
    case 'textDocument/didOpen':
        docs.set(file.uri,TextDocument.create(file.uri,'lua',file.version,file.text));
        break;
    case 'textDocument/didChange':
        if (doc) TextDocument.update(doc,p.contentChanges,file.version);
        break;
    case 'textDocument/didClose':
        docs.delete(file.uri);
        break;
    case 'textDocument/semanticTokens/full':
        if (!doc) return reply(id,{data:[]});
        if (options.colors === false) {
            grammar.then(g=>reply(id,encode(g,doc.getText(),[],doc))).catch(e=>fail(id,e));
            return;
        }
        pending.set(id,{doc,version:doc.version});
        return upstream.write({...msg,method:'luahelper/getVarColor',params:{uri:file.uri}});
    case 'textDocument/foldingRange':
        return reply(id,doc ? regions(doc) : []);
    case 'textDocument/onTypeFormatting':
        return reply(id,doc && p.ch === '\n' ? annotationEnter(doc,p.position) : []);
    case 'textDocument/formatting':
    case 'textDocument/rangeFormatting':
        if (!doc) return reply(id,[]);
        return format(id,doc,p.range);
    }
    upstream.write(msg);
}

async function fromEngine(msg) {
    if (!msg.method && msg.id === 'luahelper-online')
        return log('LuaHelper 在线人数 ' + (msg.result?.Num || 0));
    if (msg.method === 'luahelper/progressReport') {
        const message = msg.params.text ?? msg.params.Text;
        if (progressToken != null) progress('report',message);
        else log(message);
        return;
    }
    if (!msg.method && msg.id === initId && msg.result?.capabilities) {
        progress('end','工作区分析完成');
        const caps = msg.result.capabilities;
        caps.semanticTokensProvider = {
            full:true,legend:{tokenTypes:types,tokenModifiers:['static']}
        };
        caps.foldingRangeProvider = true;
        caps.documentOnTypeFormattingProvider = {firstTriggerCharacter:'\n'};
        caps.documentFormattingProvider = true;
        caps.documentRangeFormattingProvider = true;
    }
    if (!msg.method && pending.has(msg.id)) {
        const {doc,version} = pending.get(msg.id);
        pending.delete(msg.id);
        if (msg.error) return downstream.write(msg);
        const syntax = await grammar;
        if (doc.version !== version || docs.get(doc.uri) !== doc)
            return downstream.write({jsonrpc:'2.0',id:msg.id,error:{code:-32801,message:'Document changed'}});
        return reply(msg.id,encode(syntax,doc.getText(),msg.result,doc));
    }
    downstream.write(msg);
}

new StreamMessageReader(process.stdin).listen(fromEditor);
new StreamMessageReader(socket || engine.stdout).listen(m => fromEngine(m).catch(e=>fail(m.id,e)));
function stop() {
    if (socket) socket.destroy();
    else engine.kill();
}
process.stdin.on('end',stop);
process.on('exit',stop);
engine.on(socket ? 'close' : 'exit',code=>process.exit(code ? 1 : 0));
