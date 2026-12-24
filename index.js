/**
 * 抖音视频链接下载 — DeepSeek Harness host plugin.
 *
 * Registers the `douyin_video_download` tool. It resolves a Douyin share link
 * (short link, video link, iesdouyin share link, or whole share text) to a
 * public work, reads the work data embedded in the mobile share page, and
 * downloads the video (or the images of a photo post) to the desktop.
 */
import { createWriteStream } from 'node:fs'
import { mkdir, rename, stat, unlink } from 'node:fs/promises'
import { homedir } from 'node:os'
import { join } from 'node:path'
import { Readable } from 'node:stream'
import { pipeline } from 'node:stream/promises'

export const name = 'douyin-video-download'
export const inject = ['tools']

const MOBILE_UA = 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) '
  + 'AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.0 Mobile/15E148 Safari/604.1'
const MOBILE_HEADERS = {
  'user-agent': MOBILE_UA,
  'accept-language': 'zh-CN,zh;q=0.9',
  accept: 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8',
}
const DOWNLOAD_HEADERS = {
  'user-agent': MOBILE_UA,
  referer: 'https://www.douyin.com/',
  accept: '*/*',
}
const URL_RE = /https?:\/\/[^\s，。！？、"'）)】\]]+/i
const ID_RE = /(?:^|\/)(?:video|share\/video)\/(\d{15,25})/
const ID_QUERY_RE = /[?&](?:modal_id|aweme_id|vid)=(\d{15,25})/

function extractLink(input) {
  const text = typeof input === 'string' ? input : ''
  const match = text.match(URL_RE)
  if (!match) {
    throw new Error('没有在输入里找到链接，请粘贴抖音分享链接或整段分享文案')
  }
  return match[0].replace(/[.,;:!?\])]+$/, '')
}

async function resolveAwemeId(link, signal) {
  const trimmed = link.trim()
  if (/^\d{15,25}$/.test(trimmed)) return trimmed
  const direct = trimmed.match(ID_RE) || trimmed.match(ID_QUERY_RE)
  if (direct) return direct[1]

  const response = await fetch(trimmed, {
    headers: MOBILE_HEADERS,
    redirect: 'follow',
    signal,
  })
  const finalUrl = response.url || trimmed
  const fromUrl = finalUrl.match(ID_RE) || finalUrl.match(ID_QUERY_RE)
  if (fromUrl) {
    await response.body?.cancel?.().catch(() => {})
    return fromUrl[1]
  }
  const html = await response.text()
  const fromHtml = html.match(/\/video\/(\d{15,25})/) || html.match(ID_QUERY_RE)
  if (fromHtml) return fromHtml[1]
  throw new Error('没能从链接解析出作品 ID，请换成 www.douyin.com/video/... 形式再试')
}

function extractRouterData(html) {
  const marker = html.indexOf('window._ROUTER_DATA')
  if (marker < 0) return null
  const start = html.indexOf('{', marker)
  if (start < 0) return null
  let depth = 0
  let inString = false
  let escaped = false
  for (let index = start; index < html.length; index += 1) {
    const char = html[index]
    if (inString) {
      if (escaped) escaped = false
      else if (char === '\\') escaped = true
      else if (char === '"') inString = false
    } else if (char === '"') {
      inString = true
    } else if (char === '{') {
      depth += 1
    } else if (char === '}') {
      depth -= 1
      if (depth === 0) {
        try {
          return JSON.parse(html.slice(start, index + 1))
        } catch {
          return null
        }
      }
    }
  }
  return null
}

async function fetchWorkItem(awemeId, signal) {
  const response = await fetch(`https://www.iesdouyin.com/share/video/${awemeId}/`, {
    headers: MOBILE_HEADERS,
    redirect: 'follow',
    signal,
  })
  if (!response.ok) {
    throw new Error(`抖音分享页请求失败（HTTP ${response.status}）`)
  }
  const html = await response.text()
  const data = extractRouterData(html)
  if (!data) {
    throw new Error('抖音分享页里没有找到作品数据，页面可能改版了')
  }
  for (const entry of Object.values(data.loaderData || {})) {
    const items = entry && entry.videoInfoRes && entry.videoInfoRes.item_list
    if (Array.isArray(items) && items.length > 0) return items[0]
  }
  throw new Error('分享页里没有作品数据（可能是私密、已删除，或需要登录）')
}

function safeName(value, limit = 36) {
  let text = String(value || '')
    .replace(/#/g, ' ')
    .replace(/[\\/:*?"<>|\r\n\t]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .replace(/[. ]+$/g, '')
  if (text.length > limit) text = text.slice(0, limit).trim()
  return text || 'douyin'
}

async function uniqueFile(target) {
  try {
    await stat(target)
  } catch {
    return target
  }
  const dot = target.lastIndexOf('.')
  const base = dot > 0 ? target.slice(0, dot) : target
  const extension = dot > 0 ? target.slice(dot) : ''
  for (let index = 2; index < 1000; index += 1) {
    const candidate = `${base}-${index}${extension}`
    try {
      await stat(candidate)
    } catch {
      return candidate
    }
  }
  return `${base}-${Date.now()}${extension}`
}

async function fetchToFile(url, target, signal, minBytes) {
  const response = await fetch(url, {
    headers: DOWNLOAD_HEADERS,
    redirect: 'follow',
    signal,
  })
  if (!response.ok) throw new Error(`HTTP ${response.status}`)
  const contentType = response.headers.get('content-type') || ''
  if (/^(text\/|application\/json|application\/xhtml)/i.test(contentType)) {
    throw new Error(`返回的不是媒体文件（${contentType}）`)
  }
  if (!response.body) throw new Error('响应没有内容')

  const temporary = `${target}.part`
  try {
    await pipeline(Readable.fromWeb(response.body), createWriteStream(temporary), { signal })
    const info = await stat(temporary)
    if (info.size < minBytes) throw new Error(`文件太小（${info.size} 字节）`)
    await rename(temporary, target)
    return { size: info.size, url: response.url || url }
  } catch (error) {
    await unlink(temporary).catch(() => {})
    throw error
  }
}

function videoCandidates(item) {
  const video = item.video || {}
  const playAddress = video.play_addr || {}
  const candidates = []
  const seen = new Set()
  const add = (url) => {
    if (typeof url === 'string' && url && !seen.has(url)) {
      seen.add(url)
      candidates.push(url)
    }
  }

  if (playAddress.uri) {
    for (const ratio of ['1080p', '720p', '540p', '360p']) {
      add('https://aweme.snssdk.com/aweme/v1/play/?line=0'
        + `&ratio=${ratio}&video_id=${encodeURIComponent(playAddress.uri)}`)
    }
    for (const url of playAddress.url_list || []) add(url.replace('/playwm/', '/play/'))
  }
  for (const url of playAddress.url_list || []) add(url)
  for (const key of ['download_addr', 'download_suffix_logo_addr']) {
    for (const url of (video[key] && video[key].url_list) || []) {
      add(url.replace('/playwm/', '/play/'))
    }
  }
  return candidates
}

async function downloadVideo(item, outDir, signal) {
  const id = String(item.aweme_id || '')
  const author = (item.author && item.author.nickname) || ''
  const description = item.desc || ''
  const target = await uniqueFile(join(outDir, `${safeName(`${author}-${description}`)}-${id}.mp4`))
  const candidates = videoCandidates(item)
  if (candidates.length === 0) throw new Error('作品数据里没有可用的视频地址')

  let lastError
  for (const url of candidates) {
    try {
      const { size } = await fetchToFile(url, target, signal, 1024)
      return { file: target, size }
    } catch (error) {
      lastError = error
    }
  }
  throw new Error(`所有视频地址都下载失败：${lastError ? lastError.message : '未知原因'}`)
}

async function downloadImages(item, outDir, signal) {
  const id = String(item.aweme_id || '')
  const author = (item.author && item.author.nickname) || ''
  const description = item.desc || ''
  const stem = `${safeName(`${author}-${description}`)}-${id}`
  const files = []

  for (let index = 0; index < item.images.length; index += 1) {
    const image = item.images[index] || {}
    const urls = [...(image.url_list || []), ...(image.download_url_list || [])]
    if (urls.length === 0) continue
    const target = await uniqueFile(
      join(outDir, `${stem}-${String(index + 1).padStart(2, '0')}.jpg`),
    )
    let lastError
    let saved = false
    for (const url of urls) {
      try {
        await fetchToFile(url, target, signal, 64)
        files.push(target)
        saved = true
        break
      } catch (error) {
        lastError = error
      }
    }
    if (!saved) {
      throw new Error(`第 ${index + 1} 张图片下载失败：${lastError ? lastError.message : '未知原因'}`)
    }
  }
  return files
}

const tool = {
  name: 'douyin_video_download',
  description:
    '把抖音分享链接、整段分享文案或作品 ID 中的公开作品下载到本机（默认桌面）。'
    + '视频通常保存为 1080p 无水印 MP4，图文作品保存全部原图；返回保存路径和大小。'
    + '支持 v.douyin.com 短链、www.douyin.com/video/... 链接和 iesdouyin 分享链接。'
    + '仅支持公开作品，私密、已删除或需要登录的作品会失败。',
  parameters: {
    type: 'object',
    properties: {
      link: {
        type: 'string',
        description: '抖音分享链接、整段分享文案、www.douyin.com/video/... 链接，或数字作品 ID。',
      },
      output_dir: {
        type: 'string',
        description: '保存目录；省略时保存到当前用户的桌面。',
      },
    },
    required: ['link'],
    additionalProperties: false,
  },
  output: {
    schema: {
      type: 'object',
      additionalProperties: false,
      properties: {
        ok: { type: 'boolean' },
        type: { type: 'string', enum: ['video', 'images'] },
        id: { type: 'string' },
        author: { type: 'string' },
        title: { type: 'string' },
        file: { type: 'string' },
        files: { type: 'array', items: { type: 'string' } },
        size_mb: { type: 'number' },
      },
      required: ['ok', 'type', 'id', 'file'],
    },
    render: (_args, value) => {
      if (value.type === 'images') {
        return [{
          type: 'text',
          text: `已保存 ${value.files.length} 张图片到：\n${value.files.join('\n')}`,
        }]
      }
      return [{
        type: 'text',
        text: `已保存视频到：${value.file}（${value.size_mb} MB）`,
      }]
    },
  },
  timeoutMs: 300_000,
  async execute(args, exec) {
    const link = args && typeof args.link === 'string' ? args.link.trim() : ''
    if (!link) throw new Error('link 必须是非空字符串')
    const outputDir = args && typeof args.output_dir === 'string' && args.output_dir.trim()
      ? args.output_dir.trim()
      : join(homedir(), 'Desktop')
    const signal = exec && exec.signal

    const url = extractLink(link)
    const awemeId = await resolveAwemeId(url, signal)
    const item = await fetchWorkItem(awemeId, signal)
    await mkdir(outputDir, { recursive: true })

    const author = (item.author && item.author.nickname) || ''
    const title = item.desc || ''

    if (Array.isArray(item.images) && item.images.length > 0) {
      const files = await downloadImages(item, outputDir, signal)
      if (files.length === 0) throw new Error('图文作品里没有可下载的图片')
      return {
        ok: true,
        type: 'images',
        id: String(item.aweme_id || awemeId),
        author,
        title,
        file: files[0],
        files,
      }
    }

    const { file, size } = await downloadVideo(item, outputDir, signal)
    return {
      ok: true,
      type: 'video',
      id: String(item.aweme_id || awemeId),
      author,
      title,
      file,
      size_mb: Math.round((size / 1_048_576) * 100) / 100,
    }
  },
}

export function apply(ctx) {
  ctx.tools.register(tool)
}
