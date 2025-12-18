// src/lib/token.ts
import { ethers } from 'ethers'
import TokenAbi from '@/abis/my-token.json'
import { getProvider } from '@/lib/contract'

// signer 붙은 token 컨트랙트 (트랜잭션용)
export async function getTokenContract(tokenAddress: string) {
  const provider = getProvider()
  const signer = await provider?.getSigner()
  if (!provider || !signer) throw new Error('지갑이 연결되지 않았습니다.')
  return new ethers.Contract(tokenAddress, TokenAbi, signer)
}

// 읽기 전용
export function getTokenContractRead(tokenAddress: string) {
  const provider = getProvider()
  if (!provider) throw new Error('MetaMask가 설치되어 있지 않습니다.')
  return new ethers.Contract(tokenAddress, TokenAbi, provider)
}

// ✅ decimals (없으면 18 가정)
export async function getTokenDecimals(tokenAddress: string): Promise<number> {
  try {
    const token = getTokenContractRead(tokenAddress)
    const d = await token.decimals()
    return Number(d)
  } catch {
    return 18
  }
}

// ✅ 1) 토큰 드랍(클레임)
export async function claimToken(tokenAddress: string) {
  try {
    const token = await getTokenContract(tokenAddress)
    const tx = await token.claim()
    return await tx.wait()
  } catch (e: any) {
    const msg = e?.shortMessage || e?.reason || e?.message || ''
    if (String(msg).includes('cooldown')) {
      throw new Error('아직 토큰을 다시 받을 수 없습니다. (cooldown)')
    }
    throw e
  }
}

// ✅ 2) 잔액 조회(읽기 전용)
export async function balanceOf(tokenAddress: string, owner: string) {
  const token = getTokenContractRead(tokenAddress)
  return await token.balanceOf(owner)
}

// ✅ 3) 마켓에 결제 승인(approve)
export async function approveToken(
  tokenAddress: string,
  spender: string,
  amount: bigint
) {
  const token = await getTokenContract(tokenAddress)
  const tx = await token.approve(spender, amount)
  return await tx.wait()
}

// ✅ 4) 승인량 확인(allowance)
export async function allowance(
  tokenAddress: string,
  owner: string,
  spender: string
) {
  const token = getTokenContractRead(tokenAddress)
  return await token.allowance(owner, spender)
}
