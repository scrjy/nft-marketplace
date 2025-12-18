// src/lib/contract.ts
import { ethers } from 'ethers'
import NftAbi from '@/abis/my-nft.json'

/** 브라우저의 MetaMask provider 가져오기 */
export function getProvider() {
  if (typeof window === 'undefined') return null
  const { ethereum } = window as any
  if (!ethereum) {
    alert('MetaMask가 설치되어 있지 않습니다.')
    return null
  }
  return new ethers.BrowserProvider(ethereum)
}

/** ✅ 현재 연결된 지갑 주소 */
export async function getCurrentWalletAddress() {
  const provider = getProvider()
  if (!provider) throw new Error('MetaMask가 설치되어 있지 않습니다.')
  const signer = await provider.getSigner()
  return await signer.getAddress()
}

/** ✅ NFT 컨트랙트 인스턴스 */
export async function getNftContract() {
  const provider = getProvider()
  const signer = await provider?.getSigner()
  if (!provider || !signer) throw new Error('지갑이 연결되지 않았습니다.')

  const NFT_ADDRESS = process.env.NEXT_PUBLIC_NFT_ADDRESS
  if (!NFT_ADDRESS) throw new Error('NEXT_PUBLIC_NFT_ADDRESS가 없습니다.')

  return new ethers.Contract(NFT_ADDRESS, NftAbi, signer)
}

/** ipfs://CID → https 게이트웨이 URL */
export function ipfsToHttp(uri: string | undefined): string {
  if (!uri) return ''
  if (uri.startsWith('ipfs://')) {
    const cid = uri.replace('ipfs://', '')
    return `https://gateway.pinata.cloud/ipfs/${cid}`
  }
  return uri
}

/**
 * ✅ 온체인에서 특정 주소 보유 NFT 목록 조회
 * 우선순위:
 * 1) tokensOfOwner(owner) 있으면 사용
 * 2) 없으면 ERC721Enumerable(tokenOfOwnerByIndex)로 fallback
 * 3) 둘 다 없으면 "열거 불가" 에러
 */
export async function getOwnedNFTsOnChainByAddress(ownerAddress: string) {
  const nft = await getNftContract()

  // 1) tokensOfOwner가 있으면 사용
  if (typeof (nft as any).tokensOfOwner === 'function') {
    const tokenIdBigints: bigint[] = await (nft as any).tokensOfOwner(
      ownerAddress
    )
    return await loadMetasFromTokenIds(nft, tokenIdBigints)
  }

  // 2) ERC721Enumerable fallback
  if (
    typeof (nft as any).balanceOf === 'function' &&
    typeof (nft as any).tokenOfOwnerByIndex === 'function'
  ) {
    const balanceBn: bigint = await (nft as any).balanceOf(ownerAddress)
    const balance = Number(balanceBn)

    const tokenIdBigints: bigint[] = []
    for (let i = 0; i < balance; i++) {
      const id: bigint = await (nft as any).tokenOfOwnerByIndex(ownerAddress, i)
      tokenIdBigints.push(id)
    }

    return await loadMetasFromTokenIds(nft, tokenIdBigints)
  }

  // 3) 둘 다 없으면: 현재 ABI/컨트랙트가 “소유 토큰 열거” 기능이 없는 것
  return []
}

// tokenId 리스트로 tokenURI/이미지 로딩
async function loadMetasFromTokenIds(nft: any, tokenIdBigints: bigint[]) {
  const results: {
    tokenId: number
    metadataURI: string
    imageUrl: string
    rawMetadata?: any
  }[] = []

  for (const idBn of tokenIdBigints) {
    const tokenId = Number(idBn)

    try {
      const metadataURI: string = await nft.tokenURI(tokenId)
      const metaUrl = ipfsToHttp(metadataURI)

      let imageUrl = ''
      let rawMetadata: any = null

      try {
        const res = await fetch(metaUrl)
        if (res.ok) {
          const bodyText = await res.text()
          const trimmed = bodyText.trim()

          if (trimmed.startsWith('{') || trimmed.startsWith('[')) {
            try {
              const meta = JSON.parse(trimmed)
              rawMetadata = meta
              const imgField = (meta as any).image || (meta as any).image_url
              imageUrl =
                typeof imgField === 'string' ? ipfsToHttp(imgField) : metaUrl
            } catch {
              imageUrl = metaUrl
            }
          } else {
            imageUrl = metaUrl
          }
        } else {
          imageUrl = metaUrl
        }
      } catch {
        imageUrl = metaUrl
      }

      results.push({ tokenId, metadataURI, imageUrl, rawMetadata })
    } catch (err) {
      console.error(`tokenURI(${tokenId}) 조회 실패`, err)
    }
  }

  return results
}
