import { lstat, readdir, realpath, open, link, unlink } from 'node:fs/promises';
import path from 'node:path';
import { check, refused, type Tool } from './registry.js';

const excluded =
  /^(?:\.|node_modules$|dist$|credentials?\b|secrets?\b|id_rsa|paid_model\.ya?ml$)|\.(?:pem|env|pfx|key|kdbx|sqlite|db)$/i;
const textFile = /\.(?:md|txt|json|csv|log|ts|tsx|js|jsx|mjs|css|html|ya?ml|xml|py|toml)$/i;
const writable = /\.(?:md|txt|csv|json)$/i;
function segments(value: string) {
  if (!value || value === '.') return [];
  const parts = value.split(/[\\/]/);
  if (
    parts.some(
      (s) =>
        !s ||
        excluded.test(s) ||
        /[. ]$|[:*?"<>|\x00-\x1f]/.test(s) ||
        /^(con|prn|aux|nul|com\d|lpt\d)(\.|$)/i.test(s),
    )
  )
    throw Error('路径不在授权范围');
  return parts;
}
export async function resolveSafe(root: string, value: string, create = false) {
  if (!path.isAbsolute(root) || (await realpath(root)) !== root) throw Error('请重新授权目录');
  const parts = segments(value);
  let file = root;
  for (const [i, part] of parts.entries()) {
    file = path.join(file, part);
    if (create && i === parts.length - 1) {
      try {
        await lstat(file);
      } catch (e) {
        if ((e as NodeJS.ErrnoException).code === 'ENOENT') return file;
        throw e;
      }
      throw Error('目标已存在');
    }
    const info = await lstat(file);
    if (
      info.isSymbolicLink() ||
      (!info.isFile() && !info.isDirectory()) ||
      (info.isFile() && info.nlink !== 1)
    )
      throw Error('拒绝访问链接或特殊文件');
    const actual = await realpath(file);
    if (path.relative(file, actual) !== '' || path.relative(root, actual).startsWith('..'))
      throw Error('路径已改变');
  }
  return file;
}
async function readText(file: string) {
  if (!textFile.test(file)) throw Error('不支持此文件类型');
  const fd = await open(file, 'r');
  try {
    const st = await fd.stat();
    if (!st.isFile() || st.nlink !== 1 || st.size > 1024 * 1024) throw Error('文件不可读或超过 1 MB');
    const buffer = Buffer.alloc(st.size);
    await fd.read(buffer, 0, st.size, 0);
    if (buffer.includes(0)) throw Error('二进制文件');
    return buffer.toString('utf8');
  } finally {
    await fd.close();
  }
}
const operations = {
  list_directory: '列出目录',
  search_files: '搜索文件名',
  search_content: '搜索文本内容',
  read_file: '读取文本文件',
  get_file_info: '查看文件信息',
  create_file: '新建文件',
  write_file: '覆盖文本文件',
  move_file: '移动文件',
};
export function filesystem(root: string): Tool[] {
  return Object.entries(operations).map(([name, label]) => {
    const fields: Record<string, object> = {
      path: { type: 'string', maxLength: 512, description: '相对路径，根目录使用 .' },
    };
    if (name.startsWith('search')) fields.query = { type: 'string', minLength: 1, maxLength: 120 };
    if (['create_file', 'write_file'].includes(name)) fields.content = { type: 'string', maxLength: 32000 };
    if (name === 'move_file') fields.destination = { type: 'string', maxLength: 512 };
    const required = Object.keys(fields);
    if (name === 'read_file')
      fields.offset = { type: 'integer', minimum: 0, description: '字符偏移，每次最多 10000 字符' };
    return {
      name,
      label,
      description: `${label}。只使用授权目录内的相对路径，写入或移动仅限 md/txt/csv/json。`,
      parameters: { type: 'object', properties: fields, required, additionalProperties: false },
      async run(args, ctx) {
        check(ctx);
        const { path: rel, query, content, destination } = args as Record<string, string>;
        const file = await resolveSafe(root, rel, name === 'create_file');
        if (name === 'list_directory' || name.startsWith('search')) {
          const queue = [rel];
          const hits: string[] = [];
          let visited = 0;
          while (queue.length && visited < 1200 && hits.length < 100) {
            const dir = queue.shift()!;
            for (const entry of await readdir(await resolveSafe(root, dir), { withFileTypes: true })) {
              check(ctx);
              if (++visited > 1200 || hits.length >= 100) break;
              if (entry.isSymbolicLink() || excluded.test(entry.name)) continue;
              const key = path.join(dir, entry.name);
              if (name === 'list_directory') hits.push(key + (entry.isDirectory() ? '/' : ''));
              else if (entry.isDirectory()) queue.push(key);
              else if (name === 'search_files') {
                if (entry.name.toLowerCase().includes(query.toLowerCase())) hits.push(key);
              } else if (textFile.test(key)) {
                try {
                  const lines = (await readText(await resolveSafe(root, key))).split(/\r?\n/);
                  const n = lines.findIndex((l) => l.toLowerCase().includes(query.toLowerCase()));
                  if (n >= 0) hits.push(`${key}:${n + 1}: ${lines[n].slice(0, 220)}`);
                } catch {
                  /* skip unreadable entries */
                }
              }
            }
          }
          return { text: hits.join('\n').slice(0, 10000) || '无匹配项', source: rel };
        }
        if (name === 'read_file') {
          const offset = Number(args.offset || 0);
          const text = await readText(file);
          return {
            text: `${rel} [${offset}/${text.length}]\n${text.slice(offset, offset + 10000)}`,
            source: rel,
          };
        }
        if (name === 'get_file_info') {
          const st = await lstat(file);
          return {
            text: JSON.stringify({
              path: rel,
              bytes: st.size,
              modified: st.mtime,
              directory: st.isDirectory(),
            }),
            source: rel,
          };
        }
        if (!writable.test(file)) throw Error('不可写类型');
        const moving = name === 'move_file';
        const target = moving ? await resolveSafe(root, destination, true) : file;
        if (!writable.test(target) || (moving && path.extname(file) !== path.extname(target)))
          throw Error('不支持更改文件类型');
        const old = name === 'create_file' ? '' : await readText(file);
        if (old.length > 64000 && !moving) throw Error('文件过大，无法预览');
        const preview = moving
          ? `${file}\n→ ${target}`
          : name === 'create_file'
            ? content
            : `原文：\n${old}\n\n替换为：\n${content}`;
        if (!(await ctx.ask({ kind: 'operation', title: label, target: file, preview }))) return refused;
        check(ctx);
        await resolveSafe(root, rel, name === 'create_file');
        if (moving) {
          await resolveSafe(root, destination, true);
          if ((await readText(file)) !== old) throw Error('文件已改变');
          // Atomic no-overwrite creation on the same volume; never replace an existing destination.
          await link(file, target);
          await unlink(file);
        } else {
          const fd = await open(file, name === 'create_file' ? 'wx' : 'r+');
          try {
            if (
              (await fd.stat()).nlink !== 1 ||
              (name === 'write_file' && (await fd.readFile('utf8')) !== old)
            )
              throw Error('文件已改变');
            check(ctx);
            const bytes = Buffer.from(content, 'utf8');
            let offset = 0;
            while (offset < bytes.length) {
              const { bytesWritten } = await fd.write(bytes, offset, bytes.length - offset, offset);
              if (!bytesWritten) throw Error('写入失败');
              offset += bytesWritten;
            }
            await fd.truncate(bytes.length);
          } finally {
            await fd.close();
          }
        }
        return { text: '操作成功', public: true };
      },
    };
  });
}
