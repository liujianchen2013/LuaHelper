const path = require('node:path');
const fs = require('node:fs');
const esbuild = require('esbuild');
const here = __dirname;
const outdir = process.argv[2];
esbuild.build({
    entryPoints:['server.js','debug.js','commands.js'], outdir, bundle:true, platform:'node',
    nodePaths:[path.join(here,'node_modules')], target:'node18',
    alias:{vscode:path.join(here,'editor.js')},
    plugins:[{name:'luapanda',setup(build) {
        build.onLoad({filter:/[\\/]vscode-debugadapter[\\/]lib[\\/]protocol\.js$/}, ({path})=>({
            contents:fs.readFileSync(path,'utf8').replace('new Buffer(0)','Buffer.alloc(0)')
        }));
        build.onLoad({filter:/[\\/]common[\\/]pathManager\.ts$/}, ({path})=>({
            contents:fs.readFileSync(path,'utf8').replace("import { isArray } from 'util';","const isArray = Array.isArray;"),
            loader:'ts'
        }));
        build.onLoad({filter:/[\\/]debug[\\/]luaDebug\.ts$/}, ({path})=>{
            const code = fs.readFileSync(path,'utf8');
            const bound = code.replace(/\.listen\(this\.TCPPort,\s*0\s*,/, ".listen(this.TCPPort, '127.0.0.1',");
            if (code === bound) throw Error('Check LuaPanda listener before upgrading');
            return {contents:bound.replace('./breakpoint','./breakPoint'),loader:'ts'};
        });
    }}]
}).catch(()=>process.exitCode=1);
