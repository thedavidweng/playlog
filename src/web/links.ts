import type { CatalogGame, Platform } from '../types'

export interface DatabaseLink {
  name: string
  short: string
  url: string
  isSearch: boolean
}

const PC_PLATFORMS = new Set<Platform>(['steam', 'epic', 'gog', 'ea', 'ubisoft', 'amazon-games'])

export function databaseLinks(game: CatalogGame): DatabaseLink[] {
  const title = encodeURIComponent(game.titleEn ?? game.title)
  const ids = game.links ?? {}
  const appId = game.steamAppId
  const out: DatabaseLink[] = []
  const add = (name: string, short: string, url: string, isSearch = false) =>
    out.push({ name, short, url, isSearch })

  if (ids.hltb) add('HowLongToBeat', 'HLTB', `https://howlongtobeat.com/game/${ids.hltb}`)
  else add('HowLongToBeat', 'HLTB', `https://howlongtobeat.com/?q=${title}`, true)

  if (appId) add('SteamDB', 'SteamDB', `https://steamdb.info/app/${appId}/`)

  if (appId) add('ProtonDB', 'ProtonDB', `https://www.protondb.com/app/${appId}`)

  if (ids.pcgamingwiki) {
    const page = encodeURI(ids.pcgamingwiki).replaceAll('?', '%3F')
    add('PCGamingWiki', 'PCGW', `https://www.pcgamingwiki.com/wiki/${page}`)
  } else if (appId) {
    add('PCGamingWiki', 'PCGW', `https://www.pcgamingwiki.com/api/appid.php?appid=${appId}`)
  } else if (game.platforms.some((p) => PC_PLATFORMS.has(p))) {
    add('PCGamingWiki', 'PCGW', `https://www.pcgamingwiki.com/w/index.php?search=${title}`, true)
  }

  if (ids.igdb) add('IGDB', 'IGDB', `https://www.igdb.com/games/${ids.igdb}`)
  else add('IGDB', 'IGDB', `https://www.igdb.com/search?q=${title}`, true)

  if (ids.wikipedia) {
    const page = encodeURIComponent(ids.wikipedia)
    add('Wikipedia', 'Wikipedia', `https://en.wikipedia.org/wiki/${page}`)
  }
  if (appId) add('Steam', 'Steam', `https://store.steampowered.com/app/${appId}/`)
  return out
}

export function coverThumbUrl(url: string): string {
  const { host } = new URL(url)
  if (host === 'shared.fastly.steamstatic.com') return url.replace('_2x.jpg', '.jpg')
  if (host === 'cdn2.steamgriddb.com') {
    return url.replace('/grid/', '/thumb/').replace(/\.\w+$/, '.jpg')
  }
  if (host === 'store-images.s-microsoft.com') return `${url}?w=300`
  if (host === 'm.media-amazon.com') return url.replace(/\.(\w+)$/, '._SX300_.$1')
  if (host === 'cdn1.epicgames.com') return `${url}?w=300&resize=1`
  return url
}
