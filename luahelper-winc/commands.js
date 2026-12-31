const path = require('node:path');
const fs = require('node:fs');
const [op,dir,version] = process.argv.slice(2);
const lib = path.join(__dirname,'debugger');
function copy(source,dest) {
    fs.mkdirSync(path.dirname(dest),{recursive:true});
    fs.copyFileSync(source,dest,fs.constants.COPYFILE_EXCL);
    console.log(dest);
}
switch (op) {
case 'insert': process.stdout.write('require("LuaPanda").start("127.0.0.1", 8818);'); break;
case 'manual':
case 'folder':
case 'format': {
    const folder = op !== 'format';
    const program = path.join(process.env.SystemRoot,folder?'explorer.exe':'System32/notepad.exe');
    const target = op === 'manual' ? path.join(__dirname,'doc','contents.html') :
        folder ? lib : path.join(__dirname,'..','luafmt.config');
    require('node:child_process').spawn(program,[target],
        {detached:true,stdio:'ignore'}).unref();
    break;
}

case 'panda': copy(path.join(lib,'LuaPanda.lua'),path.join(dir,'LuaPanda.lua')); break;
case 'socket':
    if (!/^5\.[1-4]$/.test(version)) throw Error('Unknown Lua version');
    for (const name of ['socket','mime'])
        copy(path.join(lib,'luasocket','win','x64','lua'+version,name,'core.dll'),path.join(dir,name,'core.dll'));
    break;
}
