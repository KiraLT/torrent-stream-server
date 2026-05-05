import { Logger } from 'common-stuff'

/**
 * File-like object with name and other properties
 */
export interface MediaFile {
    name: string
}

/**
 * Subtitle/Track information extracted from media files
 */
export interface MediaTrack {
    id: string
    name: string
    language?: string
    type: 'audio' | 'subtitle' | 'video'
    codec?: string
}

/**
 * Analyzes media files and extracts track information
 */
export class SubtitleService {
    constructor(private logger: Logger) {}

    /**
     * Detects if file has embedded subtitles (MKV, MP4, etc)
     */
    hasEmbeddedSubtitles(file: MediaFile): boolean {
        const mkvExtensions = ['.mkv', '.mka', '.webm']
        const mp4Extensions = ['.mp4', '.m4v']
        
        const fileName = file.name.toLowerCase()
        return [...mkvExtensions, ...mp4Extensions].some(ext => 
            fileName.endsWith(ext)
        )
    }

    /**
     * Generates a subtitle extraction URL for MKV files
     * This can be processed via ffmpeg or similar tools
     */
    getSubtitleExtractionUrl(torrentLink: string, filePath: string, language: string = 'eng'): string {
        // This URL can be called with a query param to extract subtitles
        // Format: /api/subtitle-extract?torrent=...&file=...&lang=eng
        return `/api/subtitle-extract?torrent=${encodeURIComponent(torrentLink)}&file=${encodeURIComponent(filePath)}&lang=${language}`
    }

    /**
     * Get estimated tracks from file extension and name patterns
     */
    getEstimatedTracks(file: MediaFile): MediaTrack[] {
        const tracks: MediaTrack[] = [
            {
                id: 'v1',
                name: 'Video Stream',
                type: 'video',
                codec: this.detectVideoCodec(file.name),
            },
        ]

        // Detect audio tracks from file name patterns
        if (file.name.match(/\b(stereo|2\.0|mono|5\.1|7\.1|dts|ac3)\b/i)) {
            const audioNames = file.name.match(/\b(stereo|2\.0|mono|5\.1|7\.1|dts|ac3)\b/gi) || []
            audioNames.forEach((format: string, idx: number) => {
                tracks.push({
                    id: `a${idx + 1}`,
                    name: `Audio - ${format}`,
                    type: 'audio',
                    language: this.detectLanguage(file.name),
                })
            })
        } else {
            // Default audio track
            tracks.push({
                id: 'a1',
                name: `Audio`,
                type: 'audio',
                language: this.detectLanguage(file.name),
            })
        }

        // Detect subtitle tracks
        if (file.name.match(/\b(sub|subs|subtitle|subtitles)\b/i)) {
            const languages = ['eng', 'por', 'spa', 'fra', 'deu']
            languages.forEach((lang, idx) => {
                if (file.name.toLowerCase().includes(lang)) {
                    tracks.push({
                        id: `s${idx + 1}`,
                        name: `Subtitle - ${lang}`,
                        type: 'subtitle',
                        language: lang,
                    })
                }
            })
        }

        return tracks
    }

    private detectVideoCodec(fileName: string): string {
        const fileName_lower = fileName.toLowerCase()
        if (fileName_lower.includes('h.264') || fileName_lower.includes('h264') || fileName_lower.includes('avc')) {
            return 'h264'
        }
        if (fileName_lower.includes('h.265') || fileName_lower.includes('h265') || fileName_lower.includes('hevc')) {
            return 'h265'
        }
        if (fileName_lower.includes('vp9')) {
            return 'vp9'
        }
        return 'unknown'
    }

    private detectLanguage(fileName: string): string | undefined {
        const languagePatterns: { [key: string]: string } = {
            'english|eng|en': 'eng',
            'portuguese|por|pt': 'por',
            'spanish|spa|es': 'spa',
            'french|fra|fr': 'fra',
            'german|deu|de': 'deu',
            'italian|ita|it': 'ita',
            'japanese|jpn|ja': 'jpn',
            'russian|rus|ru': 'rus',
        }

        const lowerName = fileName.toLowerCase()
        for (const [pattern, code] of Object.entries(languagePatterns)) {
            if (new RegExp(pattern).test(lowerName)) {
                return code
            }
        }

        return undefined
    }
}

export default SubtitleService
