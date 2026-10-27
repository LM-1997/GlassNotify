import http from 'node:http'
import os from 'node:os'

export interface HttpNotification {
  app: string
  title: string
  body: string
}

function log(...args: unknown[]): void {
  console.log(`[http] ${new Date().toISOString()}`, ...args)
}

/** 局域网 HTTP 接收端点：POST /notify?token=xxx，JSON {app,title,body} */
export class NotifyHttpServer {
  private server: http.Server | null = null
  private port = 0

  constructor(
    private onNotify: (n: HttpNotification) => void,
    private getToken: () => string
  ) {}

  getPort(): number {
    return this.port
  }

  /** 本机局域网 IPv4（设置界面展示转发 URL 用） */
  static lanIp(): string {
    for (const ifaces of Object.values(os.networkInterfaces())) {
      for (const iface of ifaces ?? []) {
        if (iface.family === 'IPv4' && !iface.internal) return iface.address
      }
    }
    return '127.0.0.1'
  }

  start(port: number): void {
    this.stop()
    const server = http.createServer((req, res) => this.handle(req, res))
    server.on('error', (err: NodeJS.ErrnoException) => {
      log('server error:', err.message)
    })
    server.listen(port, () => {
      this.port = port
      log(`listening on ${NotifyHttpServer.lanIp()}:${port}/notify`)
    })
    this.server = server
  }

  stop(): void {
    if (this.server) {
      this.server.close()
      this.server = null
    }
    this.port = 0
  }

  private handle(req: http.IncomingMessage, res: http.ServerResponse): void {
    res.setHeader('Access-Control-Allow-Origin', '*')
    res.setHeader('Access-Control-Allow-Methods', 'POST, GET, OPTIONS')
    res.setHeader('Access-Control-Allow-Headers', 'Content-Type, X-Glass-Token')
    if (req.method === 'OPTIONS') {
      res.writeHead(204)
      res.end()
      return
    }

    const url = new URL(req.url ?? '/', `http://${req.headers.host ?? 'localhost'}`)
    if (req.method === 'GET' && (url.pathname === '/' || url.pathname === '/notify')) {
      res.writeHead(200, { 'Content-Type': 'text/plain; charset=utf-8' })
      res.end('GlassNotify notify endpoint. POST /notify?token=xxx with JSON {app,title,body}')
      return
    }
    if (req.method === 'POST' && url.pathname === '/notify') {
      const token = url.searchParams.get('token') ?? (req.headers['x-glass-token'] as string)
      let body = ''
      let size = 0
      req.on('data', (chunk: Buffer) => {
        size += chunk.length
        if (size > 64 * 1024) {
          res.writeHead(413)
          res.end('too large')
          req.destroy()
          return
        }
        body += chunk.toString('utf8')
      })
      req.on('end', () => {
        try {
          const parsed = JSON.parse(body || '{}') as {
            app?: string
            title?: string
            body?: string
            token?: string
          }
          const supplied = token ?? parsed.token
          if (this.getToken() && supplied !== this.getToken()) {
            res.writeHead(401, { 'Content-Type': 'application/json' })
            res.end('{"ok":false,"error":"bad token"}')
            return
          }
          const app = (parsed.app ?? '通知').slice(0, 60)
          const title = (parsed.title ?? '').slice(0, 120)
          const content = (parsed.body ?? '').slice(0, 500)
          this.onNotify({ app, title, body: content })
          res.writeHead(200, { 'Content-Type': 'application/json' })
          res.end('{"ok":true}')
        } catch (err) {
          res.writeHead(400, { 'Content-Type': 'application/json' })
          res.end(`{"ok":false,"error":"${(err as Error).message}"}`)
        }
      })
      return
    }
    res.writeHead(404)
    res.end()
  }
}
