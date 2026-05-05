import { Router } from 'express'
import { HttpError, HttpStatusCodes } from 'common-stuff'
import { middleware } from 'express-openapi-validator'
import swaggerUi from 'swagger-ui-express'

import { Globals } from '../config'
import { getAuthRouter } from '../api/auth'
import { getLogsRouter } from '../api/logs'
import { getBrowseRouter } from '../api/browse'
import { getStreamRouter } from '../api/stream'
import { getTorrentsRouter } from '../api/torrents'
import { getUsageRouter } from '../api/usage'
import { handleApiErrors } from '../helpers/errors'
import { createRouter, openapi } from '../services/openapi'

export function getApiRouter(globals: Globals): Router {
    const { config, logger, dlnaService } = globals
    const app = Router()

    const apiKey = config.security.apiKey || config.security.streamApi.key

    if (config.environment === 'development') {
        app.use('/api-docs', swaggerUi.serve, swaggerUi.setup(openapi))
    }

    app.get('/status', (_req, res) => res.send({ status: 'ok' }))

    // DLNA Device Description endpoint
    app.get('/device-description.xml', (_req, res) => {
        if (!dlnaService) {
            return res.status(404).send('DLNA not available')
        }
        res.type('application/xml')
        res.send(dlnaService.getDeviceDescriptionXml(config.host, config.port))
    })

    app.get('/api/dlna/devices', async (req, res) => {
        requireApiKey(req)
        if (!dlnaService) {
            return res.status(404).send('DLNA not available')
        }

        const devices: Array<{ id: string; name: string; location: string }> =
            await dlnaService.discoverRenderers()
        res.send(
            devices.map(({ id, name, location }) => ({
                id,
                name,
                location,
            }))
        )
    })

    app.post('/api/dlna/cast', async (req, res) => {
        requireApiKey(req)
        if (!dlnaService) {
            return res.status(404).send('DLNA not available')
        }

        await dlnaService.cast(req.body)
        res.send({ success: true })
    })

    if (config.security.apiEnabled) {
        app.use(
            middleware({
                apiSpec: openapi,
                validateRequests: true,
                validateResponses: config.environment === 'development',
                ignorePaths: (path: string) => {
                    return (
                        path.startsWith('/api/dlna') ||
                        !['/api', '/stream', '/playlist'].some((v) =>
                            path.startsWith(v)
                        )
                    )
                },
                validateSecurity: apiKey
                    ? {
                          handlers: {
                              apiKey: (req) => {
                                  const [type = '', token] = (
                                      req.headers.authorization || ''
                                  ).split(' ')

                                  return (
                                      type.toLowerCase() === 'bearer' &&
                                      token === apiKey
                                  )
                              },
                          },
                      }
                    : false,
            })
        )

        app.use(
            createRouter([
                ...getAuthRouter(globals),
                ...getBrowseRouter(globals),
                ...getUsageRouter(globals),
                ...getLogsRouter(globals),
                ...getTorrentsRouter(globals),
                ...getStreamRouter(globals),
            ])
        )

        app.use('/api/?*', () => {
            throw new HttpError(HttpStatusCodes.NOT_FOUND)
        })
    } else {
        logger.info('API is disabled according to the config')
    }

    app.use(handleApiErrors(logger))

    return app

    function requireApiKey(req: any): void {
        if (!apiKey) {
            return
        }

        const [type = '', token] = (req.headers.authorization || '').split(' ')
        if (type.toLowerCase() === 'bearer' && token === apiKey) {
            return
        }

        throw new HttpError(HttpStatusCodes.FORBIDDEN)
    }
}
