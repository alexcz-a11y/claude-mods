import { atom, read, update } from 'claude-code'
import type { EngineInterface, Register } from 'claude-code'

import type { ImageEntry } from '../types'
import { CELL_ASPECT, classify, findImages, imageSources, fingerprint, fitCells, ORIGIN_LABEL, pngSize, readsImageFiles } from './core'
import type { FoundImage, Origin } from './core'

const PANE = 'image-pane'
const TITLE = 'Images'
const KEEP = 200

const images = atom({ plugin: 'image-pane', key: 'images' } as const, [])
const selected = atom({ plugin: 'image-pane', key: 'selected' } as const, null)
const seen = atom({ plugin: 'image-pane', key: 'seen' } as const, [])
const calls = atom({ plugin: 'image-pane', key: 'calls' } as const, [])

// 解码 stdin 的 base64，留作 <n>.orig.<ext>，「打开原图」找不到真实来源时打开它。
// 显示用的 PNG 先从真实来源 $4（Read 的文件、贴图的原文件）做：引擎给的那份已缩小并可能重编码成 JPEG，
// 透明背景已经丢了。来源读不到或不是图片，再回退到 stdin 那份。非 PNG 用 sips 转成 PNG（macOS 才有 sips，别处只收 PNG）。
// 报宽高，再缩小：长边超过 $5 的缩到 $5，文件超过 $6 字节的继续缩（见 FILE_LIMITS、BYTES_LIMITS）。
const SAVE = `dir=$1; name=$2; mt=$3; src=$4; max=$5; bytes=$6
mkdir -p "$dir" || exit 1
ext=\${mt#image/}; orig="$dir/$name.orig.$ext"; png="$dir/$name.png"
base64 -d > "$orig" || exit 1
done=
if [ -n "$src" ] && [ -f "$src" ]; then
  case "$(sips -g format "$src" 2>/dev/null | awk '/format:/{print $2}')" in
    png) cp "$src" "$png" && done=1 ;;
    jpeg|gif|tiff|bmp|heic|webp) sips -s format png "$src" --out "$png" >/dev/null 2>&1 && done=1 ;;
  esac
  # 认不出的文件 sips 会报 <nil>，写出的 PNG 也读不出宽度：都不算，回退。
  sips -g pixelWidth "$png" 2>/dev/null | grep -q 'pixelWidth: [0-9]' || done=
fi
if [ -z "$done" ]; then
  if [ "$mt" = image/png ]; then cp "$orig" "$png"; else
    sips -s format png "$orig" --out "$png" >/dev/null 2>&1 || exit 2
  fi
fi
sips -g pixelWidth -g pixelHeight "$png" 2>/dev/null | awk '/pixelWidth/{w=$2}/pixelHeight/{h=$2}END{print w" "h}'
# 长边超过 $max 先缩到 $max。
sips -g pixelWidth -g pixelHeight "$png" 2>/dev/null | awk -v m="$max" '/pixel/{if($2>m)big=1}END{exit !big}' && sips -Z "$max" "$png" >/dev/null 2>&1
for side in "$max" $((max * 3 / 4)) $((max / 2)) $((max / 3)); do
  [ "$(wc -c < "$png")" -le "$bytes" ] && break
  sips -Z $side "$png" >/dev/null 2>&1 || break
done`

// 终端自己读文件时（readsImageFiles）：长边 1600，栏宽画不出更多像素；herdr 把图解成 RGBA 再转给外层终端，
// 3248×2122 解开约 27 MiB，base64 后超过它 32 MiB 的图形帧上限，整张被丢掉，栏里只剩空白。
const FILE_LIMITS = ['1600', '2000000']
// 送字节时：每张新图的字节都要经过 Claude Code 写给终端。在 herdr 里实测（0.3.0）约 2.2 MB 冻住输入 2.4–4.2 秒、
// 约 0.7 MB 冻住 0.7–0.9 秒，所以缩到长边 1000、不超过 1 MB（Image 的字节上限是 2 MiB）。iTerm2 直连时没有实测。
const BYTES_LIMITS = ['1000', '1000000']

// 画图用的 base64，按序号缓存，免得每次重绘都读 2 MiB 文件。
// 热重载后清空，代价只是下一次重绘再读一次文件。
const bytes = new Map<number, string>()

async function pngOf($: EngineInterface, one: ImageEntry): Promise<string | null> {
  if (!one.file) return null
  const hit = bytes.get(one.n)
  if (hit) return hit
  try {
    const { base64 } = await $.fs.read(one.file, { as: 'bytes' })
    bytes.set(one.n, base64)
    return base64
  } catch {
    return null
  }
}

// 每个调用的工具名和参数（回复行里的 tool_use），等它的结果行到了用：分来源，Read 的图找原文件。
// 热重载后清空，代价是空档里那几张图没有工具名、Read 的图用引擎缩小过的那份。
const uses = new Map<string, { tool: string; input: Record<string, unknown> }>()

type UseBlock = { type: string; id?: unknown; name?: unknown; input?: unknown }
type ResultBlock = { type: string; tool_use_id?: unknown; content?: unknown; is_error?: unknown }

function noteUses(blocks: readonly unknown[]) {
  for (const block of blocks as readonly UseBlock[]) {
    if (block.type !== 'tool_use' || typeof block.id !== 'string' || typeof block.name !== 'string') continue
    uses.set(block.id, { tool: block.name, input: typeof block.input === 'object' && block.input !== null ? (block.input as Record<string, unknown>) : {} })
    while (uses.size > KEEP) uses.delete(uses.keys().next().value as string)
  }
}

// 只在终端里工作：session.start 时没有终端（Claude Desktop、-p、SDK）就整个 mod 不动。
// 热重载会重跑 session.start，所以放模块变量即可，丢了会在下一次 session.start 补回。
let isTerminal = false
// 终端能不能自己读图片文件（readsImageFiles），session.start 时从环境变量判断；同上，热重载后补回。
let readsFiles = false

export const register: Register = (on, options) => {
  // 换了字体或行距时在 /config 里改；终端里 `printf '\e[16t'` 回报的 `6;高;宽` 相除就是它。
  const aspect = typeof options.cellAspect === 'number' && options.cellAspect > 0 ? options.cellAspect : CELL_ASPECT

  on('session.start', async ($, e, next) => {
    const surfaces = await $.session.surfaces()
    isTerminal = e.surface === 'terminal' || surfaces.includes('terminal')
    if (!isTerminal) return next(e)
    readsFiles = readsImageFiles({
      termProgram: await $.env.get('TERM_PROGRAM'),
      term: await $.env.get('TERM'),
      kittyWindow: await $.env.get('KITTY_WINDOW_ID'),
      ssh: await $.env.get('SSH_CONNECTION'),
      tmux: await $.env.get('TMUX'),
    })

    await $.command.register({
      name: 'images',
      description: '打开本会话的图片栏（你发的图和 agent 读到、截到的图）',
    })
    if ((await read($, images)).length > 0) void $.ui.open({ id: PANE, title: TITLE })

    return next(e)
  })

  on('command.run', { command: 'images' }, async $ => {
    if (!isTerminal) return { text: 'image-pane 只在终端里显示图片。' }
    const opened = await $.ui.open({ id: PANE, title: TITLE })
    const count = (await read($, images)).length

    return { text: opened.isPlaced ? `图片栏已打开，共 ${count} 张。` : '图片栏已打开，终端放不下时会等到有空间再显示。' }
  })

  // 用户发的图：这一轮开始时，最后一条用户消息里直接带的 image 块。
  on('turn.start', async ($, e, next) => {
    const r = await next(e)
    if (!isTerminal || e.agentId !== undefined) return r
    const messages = await $.session.messages({ as: 'api' })
    const last = [...messages].reverse().find(m => m.role === 'user')
    const blocks = last?.content ?? []
    const found = blocks.filter(b => b.type === 'image').flatMap(b => findImages(b))
    // 引擎把贴的图缩小后放进消息，原文件路径在紧跟的 `[Image: source: …]` 文本里；只有一张时才对得上。
    const sources = blocks.flatMap(b => (b.type === 'text' && typeof b.text === 'string' ? imageSources(b.text) : []))
    const sourcePath = found.length === 1 && sources.length === 1 ? sources[0] : undefined
    await collect($, found, { origin: 'user', sourcePath }).catch(() => {})

    return r
  })

  // agent 的图：任何工具结果里带的图片，主循环和子 agent 都算。从对话的行里收（`session.append`），不挂 `tool.call`：
  // Claude Code 的 Code Mode 不和挂 `tool.call` 的 mod 一起开（2.1.325）。回复行里的 tool_use 给出工具名和参数，
  // 随后的 tool-result 行给出结果。
  on('session.append', { door: 'response' }, async ($, e, next) => {
    if (isTerminal) noteUses(e.message.content)
    return next(e)
  })

  on('session.append', { door: 'tool-result' }, async ($, e, next) => {
    const r = await next(e)
    if (!isTerminal) return r
    for (const block of e.message.content as readonly ResultBlock[]) {
      if (block.type !== 'tool_result' || typeof block.tool_use_id !== 'string') continue
      const id = block.tool_use_id
      await update($, calls, list => [...list, id].slice(-KEEP))
      if (block.is_error === true) continue
      const found = findImages(block.content)
      if (found.length === 0) continue
      const use = uses.get(id)
      const tool = use?.tool ?? ''
      await collect($, found, {
        origin: classify(tool),
        tool: tool || undefined,
        agentId: e.agentId,
        sourcePath: tool === 'Read' && typeof use?.input.file_path === 'string' ? use.input.file_path : undefined,
      }).catch(() => {})
    }

    return r
  })

  // 兜底：行没经过上面那个 hook 的工具结果（mod 在一轮中途才加载、热重载的空档），每一步发请求前
  // 看最后一条用户消息里的 tool_result，按 tool_use_id 收还没收过的那些。
  on('turn.step', async function* ($, e, next) {
    if (isTerminal) await collectUnseen($, e.agentId).catch(() => {})
    return yield* next(e)
  })

  on('ui.render', { component: 'Pane', requestId: PANE }, async ($, e, next) => {
    if (e.surface !== 'terminal') return next(e)
    const { Box, Text, Button, Image } = $.ui.resolve(e)
    const list = await read($, images)
    const pick = await read($, selected)
    const { bodyColumns, scroll } = e.props

    if (list.length === 0) return <Text dimColor>还没有图片。你发的图和 agent 读到、截到的图会出现在这里。</Text>

    const at = pick === null ? list.length - 1 : Math.max(0, list.findIndex(one => one.n === pick))
    const one = list[at]
    if (!one) return next(e)
    const go = (to: number) => update($, selected, () => (to >= list.length - 1 ? null : list[Math.max(0, to)]?.n ?? null))
    const size = fitCells(one.width, one.height, bodyColumns, scroll.bodyRows - 4, aspect)
    const alt = `${ORIGIN_LABEL[one.origin]} ${one.sourcePath ?? one.file ?? ''}`.trim()
    const time = new Date(one.at).toTimeString().slice(0, 5)
    // 终端能读文件时只给路径，图片字节不经过 $ 和 pty；否则送 PNG 字节。
    const source = readsFiles && one.file ? { file: one.file, format: 'png' as const } : await pngOf($, one).then(png => (png ? { png } : null))
    // Image 不接受点击，叠按钮又会盖掉像素，所以只能用按钮或热键打开。
    const target = one.sourcePath ?? one.original
    const open = () => void openOriginal($, one)

    return (
      <Box flexDirection="column">
        <Text>
          {at + 1}/{list.length} · {ORIGIN_LABEL[one.origin]}
          {one.tool ? ` · ${one.tool}` : ''}
          {one.agentId ? ` · 子 agent ${one.agentId.slice(0, 8)}` : ''}
          <Text dimColor> {time}{one.width ? ` · ${one.width}×${one.height}` : ''}</Text>
        </Text>
        {source ? (
          <Image key="shown" source={source} columns={size.columns} rows={size.rows} alt={alt} />
        ) : (
          <Text dimColor>（这张图没能转成 PNG，无法显示：{one.mediaType}）</Text>
        )}
        {one.sourcePath && <Text dimColor>{one.sourcePath}</Text>}
        <Box flexDirection="row" gap={1}>
          <Button key="prev" label="上一张" hotkey="h" onPress={() => go(at - 1)} />
          <Button key="next" label="下一张" hotkey="l" onPress={() => go(at + 1)} />
          {target && <Button key="open" label="打开原图" hotkey="o" onPress={open} />}
          <Button key="latest" label={pick === null ? '跟随最新 ✓' : '跟随最新'} hotkey="f" onPress={() => go(list.length - 1)} />
        </Box>
      </Box>
    )
  })
}

// 「打开原图」：先开真实来源（Read 的文件、贴图时引擎存的原文件），开不了再开保存时留下的原件。
async function openOriginal($: EngineInterface, one: ImageEntry) {
  for (const path of [one.sourcePath, one.original]) {
    if (!path) continue
    const run = await $.process.run(['open', path]).catch(() => null)
    if (run?.exitCode === 0) return
  }
  await $.ui.toast('打不开这张图的原图：文件可能已被移走。')
}

async function collectUnseen($: EngineInterface, agentId: string | undefined) {
  const messages = agentId === undefined ? await $.session.messages({ as: 'api' }) : await $.session.messages({ as: 'api', agentId })
  if (!Array.isArray(messages)) return
  const lastUser = messages.findLastIndex(m => m.role === 'user')
  const results = (messages[lastUser]?.content ?? []).filter(b => b.type === 'tool_result')
  if (results.length === 0) return
  const known = new Set(await read($, calls))
  const uses = (messages[lastUser - 1]?.content ?? []).filter(b => b.type === 'tool_use')
  for (const result of results) {
    const id = String(result.tool_use_id)
    if (known.has(id)) continue
    await update($, calls, list => [...list, id].slice(-KEEP))
    const found = findImages(result.content)
    if (found.length === 0) continue
    const tool = String(uses.find(u => u.id === id)?.name ?? '')
    await collect($, found, { origin: classify(tool), tool: tool || undefined, agentId })
  }
}

type Meta = { origin: Origin; tool?: string; agentId?: string; sourcePath?: string }

async function collect($: EngineInterface, found: FoundImage[], meta: Meta) {
  if (found.length === 0) return
  const known = new Set(await read($, seen))
  const fresh = found.filter(f => !known.has(fingerprint(f.base64)))
  if (fresh.length === 0) return

  const dir = `/tmp/image-pane/${await $.session.id()}`
  let n = ((await read($, images)).at(-1)?.n ?? 0) + 1
  const added: ImageEntry[] = []
  for (const f of fresh) {
    const entry: ImageEntry = { n, ...meta, mediaType: f.mediaType, at: Date.now() }
    try {
      // 一次收到几张图时对不上哪张是来源，只在一张时用它。
      const source = fresh.length === 1 ? (meta.sourcePath ?? '') : ''
      const run = await $.process.run(['/bin/sh', '-c', SAVE, 'sh', dir, String(n), f.mediaType, source, ...(readsFiles ? FILE_LIMITS : BYTES_LIMITS)], {
        stdin: f.base64,
        timeoutMs: 8000,
      })
      if (run.exitCode === 0) {
        entry.file = `${dir}/${n}.png`
        entry.original = `${dir}/${n}.orig.${f.mediaType.slice('image/'.length)}`
        const [w, h] = run.stdout.trim().split(' ').map(Number)
        const dims = w && h ? { width: w, height: h } : f.mediaType === 'image/png' ? pngSize(f.base64) : null
        if (dims) Object.assign(entry, dims)
      }
    } catch {
      // 写不出文件就只留文字条目
    }
    added.push(entry)
    n++
  }

  await update($, seen, list => [...list, ...fresh.map(f => fingerprint(f.base64))].slice(-KEEP))
  await update($, images, list => [...list, ...added].slice(-KEEP))
  void $.ui.open({ id: PANE, title: TITLE })
}
