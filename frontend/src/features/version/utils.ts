interface GitHubRelease {
    tag_name?: string
    name?: string
}

interface GitHubTag {
    name?: string
}

export async function getLatestVersion(repository: string): Promise<string> {
    const response = await fetch(
        `https://api.github.com/repos/${repository}/releases/latest`
    )

    if (response.status === 404) {
        return getLatestTagVersion(repository)
    }

    if (response.ok) {
        const data: GitHubRelease = await response.json()
        const version = normalizeVersion(data.tag_name || data.name)

        if (version) {
            return version
        }
    }

    throw new Error('Failed to fetch version')
}

async function getLatestTagVersion(repository: string): Promise<string> {
    const response = await fetch(
        `https://api.github.com/repos/${repository}/tags?per_page=1`
    )

    if (response.ok) {
        const data: GitHubTag[] = await response.json()
        const version = normalizeVersion(data[0]?.name)

        if (version) {
            return version
        }
    }

    throw new Error('Failed to fetch version')
}

function normalizeVersion(version?: string): string {
    return version?.replace(/^v/i, '') || ''
}
