import { Logger } from 'common-stuff'
import dgram from 'dgram'
import http from 'http'
import https from 'https'
import { networkInterfaces } from 'os'
import { randomUUID } from 'crypto'
import { URL } from 'url'

export interface DlnaRenderer {
    id: string
    name: string
    location: string
    avTransportControlUrl: string
}

export interface DlnaCastPayload {
    deviceId: string
    url: string
    title?: string
    type?: string
}

/**
 * Basic DLNA/UPnP Discovery Service
 * Implements M-SEARCH responses so devices can discover this server
 */
export class DlnaService {
    private logger: Logger
    private udpServer: dgram.Socket | null = null
    private isRunning = false
    private serverIp: string = '0.0.0.0'
    private port: number = 3000
    private deviceUuid: string
    private renderers = new Map<string, DlnaRenderer>()

    constructor(logger: Logger) {
        this.logger = logger
        this.deviceUuid = randomUUID()
    }

    /**
     * Start DLNA/UPnP discovery service
     */
    async start(serverIp: string, port: number): Promise<void> {
        this.serverIp =
            serverIp === '0.0.0.0' ? getOutboundIpAddress() : serverIp
        this.port = port

        try {
            this.udpServer = dgram.createSocket('udp4')

            this.udpServer.on('message', (message, rinfo) => {
                this.handleMSearch(message, rinfo)
            })

            this.udpServer.on('error', (err) => {
                this.logger.warn(`DLNA UDP Error: ${err.message}`)
            })

            // Bind to UPnP multicast address
            this.udpServer.bind(1900, () => {
                try {
                    this.udpServer?.addMembership('239.255.255.250')
                    this.isRunning = true
                    this.logger.info('DLNA/UPnP discovery service started')
                    
                    // Send periodic SSDP announcements
                    this.sendAlive()
                    setInterval(() => this.sendAlive(), 30000)
                } catch (err) {
                    this.logger.warn(`Failed to join DLNA multicast group: ${err}`)
                }
            })
        } catch (err) {
            this.logger.warn(`Failed to start DLNA service: ${err}`)
        }
    }

    /**
     * Stop DLNA service
     */
    async stop(): Promise<void> {
        if (this.udpServer) {
            this.udpServer.close()
            this.isRunning = false
            this.logger.info('DLNA service stopped')
        }
    }

    /**
     * Handle M-SEARCH discovery requests
     */
    private handleMSearch(message: Buffer, rinfo: dgram.RemoteInfo): void {
        const request = message.toString('utf-8')

        if (!request.includes('M-SEARCH')) {
            return
        }

        const st = this.extractHeaderValue(request, 'ST')
        
        // Respond to root device or media server searches
        if (st === 'ssdp:all' || st === 'upnp:rootdevice' || st === 'urn:schemas-upnp-org:device:MediaServer:1') {
            this.sendMSearchResponse(rinfo)
        }
    }

    /**
     * Send M-SEARCH response
     */
    private sendMSearchResponse(rinfo: dgram.RemoteInfo): void {
        if (!this.udpServer) return

        const response = [
            'HTTP/1.1 200 OK',
            `CACHE-CONTROL: max-age = 1800`,
            `EXT:`,
            `LOCATION: http://${this.serverIp}:${this.port}/device-description.xml`,
            `SERVER: Linux/1.0 UPnP/1.0 TorrentStreamServer/1.0`,
            `ST: urn:schemas-upnp-org:device:MediaServer:1`,
            `USN: uuid:${this.deviceUuid}::urn:schemas-upnp-org:device:MediaServer:1`,
            '',
            '',
        ].join('\r\n')

        this.udpServer.send(response, rinfo.port, rinfo.address, (err) => {
            if (err) {
                this.logger.debug(`Failed to send DLNA response: ${err.message}`)
            }
        })
    }

    /**
     * Send periodic SSDP alive announcements
     */
    private sendAlive(): void {
        if (!this.udpServer || !this.isRunning) return

        const alive = [
            'NOTIFY * HTTP/1.1',
            'HOST: 239.255.255.250:1900',
            `CACHE-CONTROL: max-age = 1800`,
            `LOCATION: http://${this.serverIp}:${this.port}/device-description.xml`,
            `SERVER: Linux/1.0 UPnP/1.0 TorrentStreamServer/1.0`,
            `NTS: ssdp:alive`,
            `NT: urn:schemas-upnp-org:device:MediaServer:1`,
            `USN: uuid:${this.deviceUuid}::urn:schemas-upnp-org:device:MediaServer:1`,
            '',
            '',
        ].join('\r\n')

        this.udpServer.send(alive, 1900, '239.255.255.250', (err) => {
            if (err) {
                this.logger.debug(`Failed to send DLNA alive: ${err.message}`)
            }
        })
    }

    /**
     * Get device description XML for DLNA clients
     */
    getDeviceDescriptionXml(serverIp: string, port: number): string {
        const uuid = this.deviceUuid
        return `<?xml version="1.0"?>
<root xmlns="urn:schemas-upnp-org:device-1-0">
  <specVersion>
    <major>1</major>
    <minor>0</minor>
  </specVersion>
  <device>
    <deviceType>urn:schemas-upnp-org:device:MediaServer:1</deviceType>
    <friendlyName>Torrent Stream Server</friendlyName>
    <manufacturer>TorrentStreamServer</manufacturer>
    <manufacturerURL>https://github.com/KiraLT/torrent-stream-server</manufacturerURL>
    <modelDescription>HTTP Torrent Streaming Server</modelDescription>
    <modelName>TorrentStreamServer</modelName>
    <modelNumber>1.0</modelNumber>
    <UDN>uuid:${uuid}</UDN>
    <serviceList>
      <service>
        <serviceType>urn:schemas-upnp-org:service:ContentDirectory:1</serviceType>
        <serviceId>urn:upnp-org:serviceId:ContentDirectory</serviceId>
        <controlURL>/upnp/control/content-directory</controlURL>
        <eventSubURL>/upnp/control/content-directory</eventSubURL>
        <SCPDURL>/upnp/ContentDirectory.xml</SCPDURL>
      </service>
      <service>
        <serviceType>urn:schemas-upnp-org:service:ConnectionManager:1</serviceType>
        <serviceId>urn:upnp-org:serviceId:ConnectionManager</serviceId>
        <controlURL>/upnp/control/connection-manager</controlURL>
        <eventSubURL>/upnp/control/connection-manager</eventSubURL>
        <SCPDURL>/upnp/ConnectionManager.xml</SCPDURL>
      </service>
    </serviceList>
  </device>
</root>`
    }

    async discoverRenderers(timeoutMs = 2500): Promise<DlnaRenderer[]> {
        const locations = await this.discoverRendererLocations(timeoutMs)
        const renderers = await Promise.all(
            locations.map((location) => this.loadRenderer(location))
        )

        renderers
            .filter((renderer): renderer is DlnaRenderer => Boolean(renderer))
            .forEach((renderer) => this.renderers.set(renderer.id, renderer))

        return Array.from(this.renderers.values())
    }

    async cast(payload: DlnaCastPayload): Promise<void> {
        let renderer = this.renderers.get(payload.deviceId)

        if (!renderer) {
            await this.discoverRenderers()
            renderer = this.renderers.get(payload.deviceId)
        }

        if (!renderer) {
            throw new Error('DLNA device not found')
        }

        await this.sendAvTransportAction(
            renderer,
            'SetAVTransportURI',
            [
                '<InstanceID>0</InstanceID>',
                `<CurrentURI>${this.escapeXml(payload.url)}</CurrentURI>`,
                `<CurrentURIMetaData>${this.escapeXml(
                    this.buildDidlMetadata(payload)
                )}</CurrentURIMetaData>`,
            ].join('')
        )

        await this.sendAvTransportAction(
            renderer,
            'Play',
            '<InstanceID>0</InstanceID><Speed>1</Speed>'
        )
    }

    /**
     * Extract header value from HTTP request
     */
    private extractHeaderValue(request: string, headerName: string): string {
        const regex = new RegExp(`${headerName}: (.*)`, 'i')
        const match = request.match(regex)
        return (match && match.length > 1) ? (match[1] as string).trim() : ''
    }

    private discoverRendererLocations(timeoutMs: number): Promise<string[]> {
        return new Promise((resolve) => {
            const socket = dgram.createSocket('udp4')
            const locations = new Set<string>()
            const searches = [
                'urn:schemas-upnp-org:device:MediaRenderer:1',
                'urn:schemas-upnp-org:service:AVTransport:1',
            ]

            const timer = setTimeout(() => {
                socket.close()
                resolve(Array.from(locations))
            }, timeoutMs)

            socket.on('message', (message) => {
                const response = message.toString('utf-8')
                const location = this.extractHeaderValue(response, 'LOCATION')
                if (location) {
                    locations.add(location)
                }
            })

            socket.on('error', (err) => {
                this.logger.warn(`DLNA discovery error: ${err.message}`)
                clearTimeout(timer)
                socket.close()
                resolve(Array.from(locations))
            })

            socket.bind(() => {
                searches.forEach((search) => {
                    const request = [
                        'M-SEARCH * HTTP/1.1',
                        'HOST: 239.255.255.250:1900',
                        'MAN: "ssdp:discover"',
                        'MX: 2',
                        `ST: ${search}`,
                        '',
                        '',
                    ].join('\r\n')

                    socket.send(request, 1900, '239.255.255.250')
                })
            })
        })
    }

    private async loadRenderer(location: string): Promise<DlnaRenderer | null> {
        try {
            const xml = await this.httpRequest({
                method: 'GET',
                url: location,
            })
            const avTransportControlUrl = this.getServiceControlUrl(
                xml,
                location,
                'urn:schemas-upnp-org:service:AVTransport:1'
            )

            if (!avTransportControlUrl) {
                return null
            }

            const udn =
                this.extractXmlValue(xml, 'UDN') ||
                `location:${location}`

            return {
                id: udn.replace(/^uuid:/, ''),
                name: this.extractXmlValue(xml, 'friendlyName') || location,
                location,
                avTransportControlUrl,
            }
        } catch (err) {
            this.logger.debug(`Failed to load DLNA renderer ${location}: ${err}`)
            return null
        }
    }

    private getServiceControlUrl(
        xml: string,
        location: string,
        serviceType: string
    ): string | undefined {
        const serviceRegex = /<service>([\s\S]*?)<\/service>/gi
        let match: RegExpExecArray | null

        while ((match = serviceRegex.exec(xml))) {
            const serviceXml = match[1] || ''
            if (!serviceXml.includes(serviceType)) {
                continue
            }

            const controlUrl = this.extractXmlValue(serviceXml, 'controlURL')
            if (!controlUrl) {
                return undefined
            }

            return new URL(controlUrl, location).href
        }

        return undefined
    }

    private async sendAvTransportAction(
        renderer: DlnaRenderer,
        action: string,
        body: string
    ): Promise<void> {
        const envelope = [
            '<?xml version="1.0" encoding="utf-8"?>',
            '<s:Envelope xmlns:s="http://schemas.xmlsoap.org/soap/envelope/"',
            's:encodingStyle="http://schemas.xmlsoap.org/soap/encoding/">',
            '<s:Body>',
            `<u:${action} xmlns:u="urn:schemas-upnp-org:service:AVTransport:1">`,
            body,
            `</u:${action}>`,
            '</s:Body>',
            '</s:Envelope>',
        ].join('')

        await this.httpRequest({
            method: 'POST',
            url: renderer.avTransportControlUrl,
            body: envelope,
            headers: {
                'Content-Type': 'text/xml; charset="utf-8"',
                SOAPAction: `"urn:schemas-upnp-org:service:AVTransport:1#${action}"`,
            },
        })
    }

    private buildDidlMetadata(payload: DlnaCastPayload): string {
        const title = this.escapeXml(payload.title || 'Torrent Stream')
        const type = this.escapeXml(payload.type || 'video/mp4')
        const url = this.escapeXml(payload.url)

        return [
            '<DIDL-Lite xmlns="urn:schemas-upnp-org:metadata-1-0/DIDL-Lite/"',
            ' xmlns:dc="http://purl.org/dc/elements/1.1/"',
            ' xmlns:upnp="urn:schemas-upnp-org:metadata-1-0/upnp/">',
            '<item id="0" parentID="0" restricted="1">',
            `<dc:title>${title}</dc:title>`,
            '<upnp:class>object.item.videoItem</upnp:class>',
            `<res protocolInfo="http-get:*:${type}:*">${url}</res>`,
            '</item>',
            '</DIDL-Lite>',
        ].join('')
    }

    private httpRequest({
        method,
        url,
        headers = {},
        body,
    }: {
        method: 'GET' | 'POST'
        url: string
        headers?: Record<string, string>
        body?: string
    }): Promise<string> {
        return new Promise((resolve, reject) => {
            const parsedUrl = new URL(url)
            const transport = parsedUrl.protocol === 'https:' ? https : http
            const req = transport.request(
                parsedUrl,
                {
                    method,
                    headers: {
                        ...headers,
                        ...(body ? { 'Content-Length': Buffer.byteLength(body).toString() } : {}),
                    },
                    timeout: 5000,
                },
                (res) => {
                    const chunks: Buffer[] = []
                    res.on('data', (chunk) => chunks.push(Buffer.from(chunk)))
                    res.on('end', () => {
                        const responseBody = Buffer.concat(chunks).toString('utf-8')
                        if (res.statusCode && res.statusCode >= 400) {
                            reject(
                                new Error(
                                    `DLNA request failed with ${res.statusCode}: ${responseBody}`
                                )
                            )
                            return
                        }
                        resolve(responseBody)
                    })
                }
            )

            req.on('error', reject)
            req.on('timeout', () => {
                req.destroy(new Error('DLNA request timed out'))
            })

            if (body) {
                req.write(body)
            }
            req.end()
        })
    }

    private extractXmlValue(xml: string, tagName: string): string {
        const regex = new RegExp(`<${tagName}[^>]*>([\\s\\S]*?)<\\/${tagName}>`, 'i')
        const match = xml.match(regex)
        const value = match && match.length > 1 ? match[1] : undefined
        return value ? this.decodeXml(value.trim()) : ''
    }

    private escapeXml(value: string): string {
        return value
            .replace(/&/g, '&amp;')
            .replace(/</g, '&lt;')
            .replace(/>/g, '&gt;')
            .replace(/"/g, '&quot;')
            .replace(/'/g, '&apos;')
    }

    private decodeXml(value: string): string {
        return value
            .replace(/&apos;/g, "'")
            .replace(/&quot;/g, '"')
            .replace(/&gt;/g, '>')
            .replace(/&lt;/g, '<')
            .replace(/&amp;/g, '&')
    }
}

function getOutboundIpAddress(): string {
    const interfaces = networkInterfaces()

    for (const name of Object.keys(interfaces)) {
        const addresses = interfaces[name]
        if (!addresses) {
            continue
        }

        for (const addr of addresses) {
            if (addr.family === 'IPv4' && !addr.internal) {
                return addr.address
            }
        }
    }

    return '127.0.0.1'
}

export default DlnaService
