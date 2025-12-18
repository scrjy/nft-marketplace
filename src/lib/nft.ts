// src/lib/nft.ts
import { ethers } from 'ethers'
import NftAbi from '@/abis/my-nft.json'
import { getProvider } from '@/lib/contract'

export async function getNftContract(nftAddress: string) {
  const provider = getProvider()
  const signer = await provider?.getSigner()
  if (!provider || !signer) throw new Error('지갑이 연결되지 않았습니다.')
  return new ethers.Contract(nftAddress, NftAbi, signer)
}

/**
 * ✅ 민팅 + tokenId 추출까지
 * - 표준 ERC-721 Transfer 이벤트( from=0x0 )에서 tokenId 뽑음
 */
export async function mintNFT(nftAddress: string, tokenURI: string) {
  const nft = await getNftContract(nftAddress)
  const tx = await nft.mint(tokenURI)
  const receipt = await tx.wait()

  let tokenId: number | null = null

  // 이벤트 파싱 (Transfer)
  try {
    const iface = new ethers.Interface(NftAbi as any)
    for (const log of receipt.logs) {
      try {
        const parsed = iface.parseLog(log)
        if (parsed?.name === 'Transfer') {
          const from = String(parsed.args.from).toLowerCase()
          if (from === '0x0000000000000000000000000000000000000000') {
            tokenId = Number(parsed.args.tokenId)
            break
          }
        }
      } catch {
        // ignore
      }
    }
  } catch {
    // ignore
  }

  // fallback: topics[3]에 tokenId가 들어오는 경우(흔함)
  if (tokenId === null) {
    const transferLog = receipt.logs.find((l: any) => l.topics?.length === 4)
    if (transferLog) tokenId = Number(BigInt(transferLog.topics[3]))
  }

  return { receipt, tokenId }
}

// 마켓에 NFT 전송 권한 주기 (추천: setApprovalForAll)
export async function setApprovalForAll(
  nftAddress: string,
  operator: string,
  approved: boolean
) {
  const nft = await getNftContract(nftAddress)
  const tx = await nft.setApprovalForAll(operator, approved)
  return await tx.wait()
}

export async function isApprovedForAll(
  nftAddress: string,
  owner: string,
  operator: string
) {
  const provider = getProvider()
  if (!provider) throw new Error('MetaMask가 설치되어 있지 않습니다.')
  const nft = new ethers.Contract(nftAddress, NftAbi, provider)
  return await nft.isApprovedForAll(owner, operator)
}
