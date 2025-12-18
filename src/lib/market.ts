import { ethers } from 'ethers'
import MarketAbi from '@/abis/marketplace.json'
import { getProvider } from '@/lib/contract'

export async function getMarketContract(marketAddress: string) {
  const provider = getProvider()
  const signer = await provider?.getSigner()
  if (!provider || !signer) throw new Error('지갑이 연결되지 않았습니다.')
  return new ethers.Contract(marketAddress, MarketAbi, signer)
}

// ✅ 읽기 전용(카운터 조회용)
async function getMarketReadContract(marketAddress: string) {
  const provider = getProvider()
  if (!provider) throw new Error('MetaMask가 설치되어 있지 않습니다.')
  return new ethers.Contract(marketAddress, MarketAbi, provider)
}

/**
 * ✅ Marketplace에 "카운터 함수"가 있으면 그걸로 다음 listingId를 알아낸다.
 * - 컨트랙트마다 이름이 달라서 흔한 후보를 여러 개 시도
 */
async function tryGetNextListingId(
  marketAddress: string
): Promise<number | null> {
  try {
    const market = await getMarketReadContract(marketAddress)

    const candidates = [
      'nextListingId',
      'nextId',
      'listingCount',
      'listingsCount',
      'getListingCount',
      'getNextListingId',
      'currentListingId',
      'currentId',
    ]

    for (const fn of candidates) {
      const f = (market as any)[fn]
      if (typeof f === 'function') {
        const v = await f()
        // bigint/number 모두 처리
        if (typeof v === 'bigint') return Number(v)
        if (typeof v === 'number') return v
        // ethers BigNumber 형태일 수도 있어서 String으로 처리
        const n = Number(String(v))
        if (!Number.isNaN(n)) return n
      }
    }
    return null
  } catch {
    return null
  }
}

/**
 * ✅ 이벤트 파싱 fallback으로 listingId 추출
 * - 컨트랙트 이벤트명이 다르면 여기에서 못 찾을 수 있음
 */
function extractListingIdFromReceiptFallback(receipt: any): number | null {
  try {
    const iface = new ethers.Interface(MarketAbi as any)

    const eventNames = new Set([
      'Listed',
      'ListingCreated',
      'NFTListed',
      'ItemListed',
      'List',
    ])

    for (const log of receipt.logs ?? []) {
      try {
        const parsed = iface.parseLog(log)
        if (!parsed?.name || !eventNames.has(parsed.name)) continue

        const args = parsed.args
        const v = (args?.listingId ?? args?.id ?? args?.[0]) as unknown

        if (typeof v === 'bigint') return Number(v)
        if (typeof v === 'number') return v

        const n = Number(String(v))
        if (!Number.isNaN(n)) return n
      } catch {
        // ignore
      }
    }
    return null
  } catch {
    return null
  }
}

/**
 * ✅ 판매 등록(list) + listingId 추출(튼튼 버전)
 *
 * priceTokenUnit: "1,000,000" (원 단위)
 * ※ 토큰 decimals=18 가정
 *
 * 우선순위:
 * 1) 카운터 함수(nextListingId류) 있으면 "list 호출 직전 값"을 listingId로 사용
 * 2) 없으면 이벤트 파싱으로 fallback
 */
export async function listNFT(
  marketAddress: string,
  nftAddress: string,
  tokenId: number,
  priceTokenUnit: string
) {
  const market = await getMarketContract(marketAddress)
  const price = ethers.parseUnits(priceTokenUnit, 18)

  // ✅ (가능하면) list 직전 카운터 값으로 listingId 확보
  const before = await tryGetNextListingId(marketAddress)

  // ✅ list 트랜잭션(메타마스크 뜸)
  const tx = await market.list(nftAddress, tokenId, price)
  const receipt = await tx.wait()

  let listingId: number | null = null

  // 1) 카운터 방식이 가능하면 before를 우선 사용
  if (before !== null && !Number.isNaN(before)) {
    listingId = before
  } else {
    // 2) 이벤트 파싱 fallback
    listingId = extractListingIdFromReceiptFallback(receipt)
  }

  return { receipt, listingId }
}

export async function buyNFT(marketAddress: string, listingId: number) {
  const market = await getMarketContract(marketAddress)
  const tx = await market.buy(listingId)
  return await tx.wait()
}
