const path = require('node:path');
const fs = require('node:fs');
const {spawn} = require('node:child_process');
const {LuaDebugSession} = require('../luahelper-vscode/src/debug/luaDebug');
const {Tools} = require('../luahelper-vscode/src/common/tools');
const {DebugLogger} = require('../luahelper-vscode/src/common/logManager');
const {OutputEvent,TerminatedEvent} = require('vscode-debugadapter');
console.log = (...args) => { if (process.env.LUAHELPER_DEBUG_LOG) console.error(...args); };
Tools.SetVSCodeExtensionPath(__dirname);
Tools.adapterVersion = require('../luahelper-vscode/package.json').version;
DebugLogger.init();

class WincSession extends LuaDebugSession {
    launchRequest(response,args) { this.startTarget(response,args,!args.program && args.name === 'LuaHelper-Attach'); }
    attachRequest(response,args) { this.startTarget(response,args,true); }

    startTarget(response,args,attach) {
        const cwd = path.resolve(args.cwd || process.cwd());
        const program = args.program && path.resolve(cwd,args.program);
        if (!fs.statSync(cwd,{throwIfNoEntry:false})?.isDirectory())
            return this.sendErrorResponse(response,1004,'Invalid working directory');
        const config = {
            connectionPort:8818,connectionIP:'127.0.0.1',stopOnEntry:true,logLevel:1,
            isNeedB64EncodeStr:true,useCHook:false,autoPathMode:true,luaFileExtension:'',
            truncatedOPath:'',DevelopmentMode:false,TempFilePath:cwd,...args,cwd,
            rootFolder:cwd,VSCodeExtensionPath:__dirname,program:'',name:'LuaHelper',tag:'winc'
        };
        if (!attach && (!program || !fs.existsSync(program)))
            return this.sendErrorResponse(response,1001,'Missing program');
        if (!Number.isInteger(config.connectionPort) || config.connectionPort < 1 || config.connectionPort > 65535)
            return this.sendErrorResponse(response,1002,'Invalid connectionPort');
        const error = e => {
            this.sendEvent(new OutputEvent(String(e)+'\n','stderr'));
            this.sendEvent(new TerminatedEvent());
        };
        if (!args.noDebug) this.initProcess(response,config);
        const run = async () => {
            this.sendResponse(response);
            if (attach) return;
            if (!args.noDebug && !this.configured) await this._configurationDone.wait(1500);
            if (this.closed) return;
            let exe = program, argv = args.args || [], env = {...process.env};
            if (/\.lua$/i.test(program) || args.luaPath) {
                const version = args.luaVersion || '5.4';
                if (!/^5\.[1-4]$/.test(version)) return error('Expected Lua 5.1–5.4');
                const libs = path.join(__dirname,'debugger','luasocket','win','x64','lua'+version);
                exe = args.luaPath || path.join(libs,'lua'+version.replace('.','')+'.exe');
                env.LUA_PATH = [path.join(__dirname,'debugger','?.lua'),...(args.packagePath || []),env.LUA_PATH || ';'].join(';');
                env.LUA_CPATH = path.join(libs,'?.dll;') + (env.LUA_CPATH || ';');
                const start = "require('LuaPanda').start('127.0.0.1',"+config.connectionPort+")";
                argv = args.noDebug ? [program,...argv] : ['-e',start,program,...argv];
            }
            const child = this.child = spawn(exe,argv,{cwd,env,windowsHide:true,stdio:['ignore','pipe','pipe']});
            child.on('error',error);
            for (const stream of ['stdout','stderr'])
                child[stream].setEncoding('utf8').on('data',s=>this.sendEvent(new OutputEvent(s,stream)));
            child.on('exit',()=>{ if (!this.connectionFlag) this.sendEvent(new TerminatedEvent()); });
        };
        const start = () => run().catch(error);
        if (args.noDebug || config.VSCodeAsClient) start();
        else this._server.once('error',e=>this.sendErrorResponse(response,1003,String(e))).once('listening',start);
    }

    configurationDoneRequest(response,args) {
        this.configured = true;
        super.configurationDoneRequest(response,args);
    }

    disconnectRequest(response,args) {
        this.closed = true;
        clearInterval(this.connectInterval);
        if (!this._server && !this._client) {
            this.child?.kill();
            return this.sendResponse(response);
        }
        super.disconnectRequest(response,args);
        this.child?.kill();
    }

    sendEvent(event) {
        if (event.event === 'terminated') {
            if (this.terminated) return;
            this.terminated = true;
        }
        super.sendEvent(event);
    }

    // LuaPanda serializes stack IDs and line numbers as strings. Winc expects DAP integers.
    sendResponse(response) {
        for (const frame of response.body?.stackFrames || []) {
            frame.id = Number(frame.id);
            frame.line = Number(frame.line);
            frame.column = Number(frame.column) || 1;
        }
        super.sendResponse(response);
    }

    shutdown() {
        this.closed = true;
        this.child?.kill();
        super.shutdown();
    }
}
WincSession.run(WincSession);
