const fs = require('node:fs');
const path = require('node:path');
const {randomUUID} = require('node:crypto');

const validName = name => typeof name === 'string' && /^[a-z0-9]+(?:[-_][a-z0-9]+)*$/.test(name) &&
  !/^(con|prn|aux|nul|com[1-9]|lpt[1-9])$/i.test(name);

function fileInfo(file) {
  const info = fs.lstatSync(file, {throwIfNoEntry:false});
  if (info?.isSymbolicLink()) throw Error('Skill packages must contain regular files and folders. Remove linked items and try again.');
  return info;
}

function definition(file) {
  if (!fileInfo(file)?.isFile()) throw Error('Choose a SKILL.md file or a skill folder containing SKILL.md.');
  const content = fs.readFileSync(file, 'utf8').replace(/^\uFEFF/, '');
  const header = content.match(/^---[^\S\r\n]*\r?\n([\s\S]*?)\r?\n---[^\S\r\n]*\r?\n([\s\S]*)$/);
  const field = key => header?.[1].match(new RegExp('^'+key+':[ \\t]*(.+)$','m'))?.[1].trim().replace(/^(['"])(.*)\1$/, '$2');
  const name = field('name');
  const description = field('description');
  if (!validName(name) || !description || !header?.[2].trim()) {
    throw Error('SKILL.md needs a lowercase name, a description, and instructions. Use letters, numbers, hyphens, or underscores in the name.');
  }
  return {name, description, content};
}

function copyPackage(source, target) {
  const info = fileInfo(source);
  if (info?.isDirectory()) {
    fs.mkdirSync(target);
    for (const name of fs.readdirSync(source)) copyPackage(path.join(source,name), path.join(target,name));
  } else if (info?.isFile()) {
    fs.copyFileSync(source,target);
  } else {
    throw Error('Skill packages must contain regular files and folders.');
  }
}

function install(next, target, backup) {
  const exists = Boolean(fileInfo(target));
  if (exists) fs.renameSync(target,backup);
  try {
    fs.renameSync(next,target);
  } catch (error) {
    if (exists) fs.renameSync(backup,target);
    throw error;
  }
}

function library(staging, installed) {
  const backups = path.join(path.dirname(installed),'innerflame-skill-backups');
  const stagePath = name => path.join(staging,name);
  const installPath = name => path.join(installed,name);
  const readStage = name => {
    const folder = stagePath(name);
    const mode = fs.readFileSync(path.join(folder,'mode'),'utf8');
    const details = definition(path.join(folder,'package','SKILL.md'));
    if (details.name !== name || !['file','folder'].includes(mode)) throw Error('Upload this skill again. The staged package is invalid.');
    return {mode,name,description:details.description};
  };
  const folderNames = dir => fs.existsSync(dir) ? fs.readdirSync(dir,{withFileTypes:true})
    .filter(entry => entry.isDirectory() && validName(entry.name)).map(entry => entry.name) : [];
  return {
    list() {
      const deployed = folderNames(installed).filter(name=>fs.existsSync(path.join(installPath(name),'SKILL.md')));
      const staged = folderNames(staging);
      return [...new Set([...deployed,...staged])].sort().map(name=>{
        const pending = staged.includes(name) ? readStage(name) : null;
        let description = pending?.description;
        if (!description) {
          try {description = definition(path.join(installPath(name),'SKILL.md')).description;}
          catch {description = '';}
        }
        return {name,description,mode:pending?.mode,installed:deployed.includes(name),pending:Boolean(pending)};
      });
    },
    upload(source, mode) {
      if (mode==='folder') {
        const relative = path.relative(fs.realpathSync(source),path.resolve(staging));
        if (relative==='' || (!relative.startsWith('..'+path.sep) && relative!=='..' && !path.isAbsolute(relative))) {
          throw Error('Choose the folder for an individual skill.');
        }
      }
      const file = mode==='folder' ? path.join(source,'SKILL.md') : source;
      const details = definition(file);
      const {name,description,content} = details;
      fs.mkdirSync(staging,{recursive:true});
      const temporary = fs.mkdtempSync(path.join(staging,'.upload-'));
      try {
        const next = path.join(temporary,'next');
        const skill = path.join(next,'package');
        fs.mkdirSync(next);
        if (mode==='folder') copyPackage(source,skill);
        else fs.mkdirSync(skill);
        fs.writeFileSync(path.join(skill,'SKILL.md'),content);
        fs.writeFileSync(path.join(next,'mode'),mode);
        install(next,stagePath(name),path.join(temporary,'previous'));
        return {name,description};
      } finally {
        fs.rmSync(temporary,{recursive:true,force:true});
      }
    },
    deploy(name) {
      if (!validName(name) || !fileInfo(stagePath(name))?.isDirectory()) throw Error('Upload a skill before deploying it.');
      const {mode} = readStage(name);
      const current = installPath(name);
      const updating = Boolean(fileInfo(current));
      if (updating && !fileInfo(current).isDirectory()) throw Error('The Brahma skill destination is occupied by a file.');
      fs.mkdirSync(installed,{recursive:true});
      fs.mkdirSync(backups,{recursive:true});
      const temporary = fs.mkdtempSync(path.join(backups,'.deploy-'));
      try {
        const packageDir = path.join(stagePath(name),'package');
        const backup = path.join(backups,name+'-'+randomUUID());
        if (mode==='file' && updating) {
          const next = path.join(temporary,'SKILL.md');
          fs.copyFileSync(path.join(packageDir,'SKILL.md'),next);
          install(next,path.join(current,'SKILL.md'),backup+'.md');
        } else {
          const next = path.join(temporary,'package');
          copyPackage(packageDir,next);
          install(next,current,backup);
        }
        const consumed = path.join(staging,'.deployed-'+randomUUID());
        fs.renameSync(stagePath(name),consumed);
        fs.rmSync(consumed,{recursive:true,force:true});
        return {name,updating};
      } finally {
        fs.rmSync(temporary,{recursive:true,force:true});
      }
    }
  };
}

module.exports = {library};
