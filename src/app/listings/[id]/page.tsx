'use client'

import { useEffect, useState, FormEvent } from 'react'
import { useParams, useRouter } from 'next/navigation'
import { useAuth } from '@/components/AuthProvider'
import { db } from '@/lib/firebase'
import {
  doc,
  getDoc,
  deleteDoc,
  updateDoc,
  setDoc,
  serverTimestamp,
} from 'firebase/firestore'

import { ethers } from 'ethers'
import { getCurrentWalletAddress, getProvider } from '@/lib/contract'
import { allowance, approveToken, getTokenDecimals } from '@/lib/token'
import { buyNFT } from '@/lib/market'
import MarketAbi from '@/abis/marketplace.json'

type Listing = {
  id: string
  name: string
  description: string
  price: number
  imageUrl: string
  tokenURI: string
  ownerUid?: string | null
  ownerAddress?: string | null
  sold?: boolean
  marketListingId?: number | null
  tokenId?: number | null
}

function toGateway(uri: string | undefined): string {
  if (!uri) return ''
  if (uri.startsWith('ipfs://')) {
    const cid = uri.replace('ipfs://', '')
    return `https://gateway.pinata.cloud/ipfs/${cid}`
  }
  return uri
}

export default function ListingDetailPage() {
  const { id } = useParams<{ id: string }>()
  const router = useRouter()
  const { user } = useAuth()

  const [item, setItem] = useState<Listing | null>(null)
  const [ownerName, setOwnerName] = useState<string | null>(null)

  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)

  const [isEditing, setIsEditing] = useState(false)
  const [editTitle, setEditTitle] = useState('')
  const [editDescription, setEditDescription] = useState('')
  const [editPrice, setEditPrice] = useState('')

  const isOwner =
    !!user && !!item && !!item.ownerUid && user.uid === item.ownerUid

  useEffect(() => {
    if (!id) return

    async function load() {
      try {
        const ref = doc(db, 'listings', String(id))
        const snap = await getDoc(ref)

        if (!snap.exists()) {
          setError('존재하지 않는 작품입니다.')
          setLoading(false)
          return
        }

        const data = snap.data() as any
        const priceNumber = parseFloat(String(data.price ?? '0')) || 0

        const listing: Listing = {
          id: snap.id,
          name: data.title ?? '',
          description: data.description ?? '',
          price: priceNumber,
          imageUrl: toGateway(data.imageURI),
          tokenURI: data.tokenURI ?? '',
          ownerUid: data.ownerUid ?? null,
          ownerAddress: data.ownerAddress ?? null,
          sold: data.sold ?? false,
          marketListingId: data.marketListingId ?? null,
          tokenId: data.tokenId ?? null,
        }

        setItem(listing)
        setEditTitle(listing.name)
        setEditDescription(listing.description ?? '')
        setEditPrice(listing.price ? String(listing.price) : '')

        if (listing.ownerUid) {
          const profileRef = doc(db, `users/${listing.ownerUid}/profile/info`)
          const profileSnap = await getDoc(profileRef)
          if (profileSnap.exists())
            setOwnerName(profileSnap.data().nickname ?? '사용자')
          else setOwnerName('사용자')
        } else {
          setOwnerName('알 수 없음')
        }
      } catch (e) {
        console.error(e)
        setError('작품 정보를 불러오는 중 오류가 발생했습니다.')
      } finally {
        setLoading(false)
      }
    }

    load()
  }, [id])

  const handleDelete = async () => {
    if (!item) return
    if (!user) return alert('로그인 후 삭제할 수 있습니다.')
    if (!isOwner) return alert('작성자만 삭제할 수 있습니다.')

    if (!confirm('정말 이 작품을 삭제하시겠습니까?')) return

    try {
      await deleteDoc(doc(db, 'listings', item.id))
      alert('삭제되었습니다.')
      router.push('/')
    } catch (e) {
      console.error(e)
      alert('삭제 중 오류가 발생했습니다.')
    }
  }

  const handleUpdate = async (e: FormEvent) => {
    e.preventDefault()
    if (!item) return
    if (!user) return alert('로그인 후 수정할 수 있습니다.')
    if (!isOwner) return alert('작성자만 수정할 수 있습니다.')

    const newTitle = editTitle.trim()
    const newDesc = editDescription.trim()
    const newPriceNumber = parseFloat(editPrice || '0') || 0

    try {
      await updateDoc(doc(db, 'listings', item.id), {
        title: newTitle,
        description: newDesc,
        price: newPriceNumber,
        updatedAt: serverTimestamp(),
      })

      setItem({
        ...item,
        name: newTitle,
        description: newDesc,
        price: newPriceNumber,
      })
      setIsEditing(false)
      alert('수정되었습니다.')
    } catch (e) {
      console.error(e)
      alert('수정 중 오류가 발생했습니다.')
    }
  }

  /**
   * ✅ 구매: "온체인 listing" 기준으로 price/active/payToken 검증 후 진행
   */
  const handlePurchase = async () => {
    if (!user) {
      alert('로그인이 필요합니다.')
      router.push('/login')
      return
    }
    if (!item) return

    try {
      const TOKEN_ENV = process.env.NEXT_PUBLIC_TOKEN_ADDRESS!
      const MARKET = process.env.NEXT_PUBLIC_MARKET_ADDRESS!
      if (!TOKEN_ENV) throw new Error('NEXT_PUBLIC_TOKEN_ADDRESS가 없습니다.')
      if (!MARKET) throw new Error('NEXT_PUBLIC_MARKET_ADDRESS가 없습니다.')

      if (item.marketListingId === null || item.marketListingId === undefined) {
        alert(
          '온체인 listingId가 없습니다. 판매등록을 먼저 온체인으로 해야 합니다.'
        )
        return
      }

      // ✅ 1) buyer 주소
      const buyer = await getCurrentWalletAddress()

      // ✅ 2) 온체인에서 listing/토큰 주소 직접 조회
      const provider = getProvider()
      if (!provider) throw new Error('MetaMask가 설치되어 있지 않습니다.')

      const marketRead = new ethers.Contract(MARKET, MarketAbi, provider)

      // Marketplace.payToken() 확인 (컨트랙트 변수명 그대로)
      // ABI에 payToken()이 없다면 여기서 에러날 수 있음 → marketplace.json에 포함되어 있어야 함
      const payTokenOnChain: string = await marketRead.payToken()
      if (payTokenOnChain.toLowerCase() !== TOKEN_ENV.toLowerCase()) {
        throw new Error(
          `토큰 주소 불일치!\n- 프론트 TOKEN: ${TOKEN_ENV}\n- 마켓 payToken: ${payTokenOnChain}\n.env.local의 NEXT_PUBLIC_TOKEN_ADDRESS를 마켓 배포 때 사용한 토큰 주소로 맞춰줘야 해.`
        )
      }

      // listings(listingId) → (seller, nft, tokenId, price, active)
      const L = await marketRead.listings(Number(item.marketListingId))
      const active: boolean = Boolean(L.active)
      const priceWei: bigint = BigInt(L.price)

      if (!active) {
        alert(
          '온체인에서 이미 비활성(inactive)된 listing 입니다. (이미 구매/취소된 상태일 수 있음)'
        )
        return
      }

      // ✅ 3) allowance 확인 → 부족하면 approve (온체인 price 그대로)
      const currentAllowance: bigint = await allowance(TOKEN_ENV, buyer, MARKET)
      if (currentAllowance < priceWei) {
        await approveToken(TOKEN_ENV, MARKET, priceWei)
      }

      // ✅ 4) buy 실행 (메타마스크 뜸)
      const receipt = await buyNFT(MARKET, Number(item.marketListingId))

      // ✅ 5) 구매 내역 저장
      await setDoc(
        doc(db, `users/${user.uid}/purchases/${item.id}`),
        {
          listingId: item.id,
          marketListingId: item.marketListingId,
          price: item.price,
          seller: item.ownerAddress,
          txHash: receipt.hash,
          purchasedAt: serverTimestamp(),
        },
        { merge: true }
      )

      // ✅ 6) 보유 NFT 저장
      const tokenId = item.tokenId
      if (tokenId !== null && tokenId !== undefined) {
        await setDoc(
          doc(db, `users/${user.uid}/nfts/${tokenId}`),
          {
            tokenId,
            tokenURI: item.tokenURI,
            imageUrl: item.imageUrl,
            listingId: item.id,
            marketListingId: item.marketListingId ?? null,
            txHash: receipt.hash,
            purchasedAt: serverTimestamp(),
          },
          { merge: true }
        )
      }

      // ✅ 7) listings 판매 완료 처리 (Firestore)
      await updateDoc(doc(db, 'listings', item.id), {
        sold: true,
        soldAt: serverTimestamp(),
      })

      alert('NFT 구매 성공!')
      setItem({ ...item, sold: true })
    } catch (err: any) {
      console.error(err)
      alert(
        '구매 실패: ' + (err?.shortMessage ?? err?.message ?? '알 수 없는 오류')
      )
    }
  }

  const handleAddToCart = async () => {
    if (!item) return
    if (!user) {
      alert('로그인 후 장바구니 이용 가능')
      router.push('/login')
      return
    }

    try {
      await setDoc(
        doc(db, `users/${user.uid}/cart/${item.id}`),
        {
          listingId: item.id,
          title: item.name,
          price: item.price,
          imageUrl: item.imageUrl,
          ownerUid: item.ownerUid ?? null,
          ownerAddress: item.ownerAddress ?? null,
          addedAt: serverTimestamp(),
        },
        { merge: true }
      )
      alert('장바구니에 담았습니다.')
    } catch (err) {
      console.error(err)
      alert('장바구니 오류')
    }
  }

  if (loading) {
    return (
      <main className="max-w-[1100px] mx-auto px-4 py-10">
        <p className="text-gray-500">불러오는 중...</p>
      </main>
    )
  }

  if (error || !item) {
    return (
      <main className="max-w-[1100px] mx-auto px-4 py-10">
        <p className="text-red-600">{error ?? '오류 발생'}</p>
        <button
          onClick={() => router.push('/')}
          className="mt-4 border px-4 py-2 rounded hover:bg-gray-100 transition"
        >
          메인으로
        </button>
      </main>
    )
  }

  const displayPrice = item.price > 0 ? `${item.price} 원` : '가격 미정'

  return (
    <main className="max-w-[1100px] mx-auto px-4 py-10">
      <div className="grid grid-cols-1 md:grid-cols-2 gap-8">
        <div>
          <img
            src={item.imageUrl}
            alt={item.name}
            className="w-full rounded-2xl border object-cover"
          />
        </div>

        <div className="space-y-6">
          <div>
            <h1 className="text-2xl font-bold mb-2">{item.name}</h1>

            <p className="text-sm text-gray-500 mb-1">
              등록한 사람: {ownerName ?? '알 수 없음'}
            </p>

            {item.sold ? (
              <p className="text-lg font-bold text-red-600">판매 완료</p>
            ) : (
              <p className="text-lg font-semibold text-violet-700">
                {displayPrice}
              </p>
            )}
          </div>

          <div>
            <h2 className="text-sm font-semibold text-gray-700">작품 설명</h2>
            <p className="text-sm text-gray-600 whitespace-pre-line">
              {item.description || '설명 없음'}
            </p>
          </div>

          {!item.sold && !isOwner && (
            <div className="flex gap-4 mt-4">
              <button
                onClick={handlePurchase}
                className="bg-green-600 text-white px-5 py-2 rounded-lg font-semibold hover:bg-green-700 transition"
              >
                NFT 구매하기
              </button>

              <button
                onClick={handleAddToCart}
                className="bg-violet-700 text-white px-5 py-2 rounded-lg font-semibold hover:bg-violet-800 transition"
              >
                장바구니 담기
              </button>
            </div>
          )}

          {isOwner && !item.sold && (
            <>
              {!isEditing ? (
                <div className="flex gap-3">
                  <button
                    onClick={() => setIsEditing(true)}
                    className="px-4 py-2 rounded-lg border border-violet-600 text-violet-700 font-medium hover:bg-violet-600 hover:text-white transition"
                  >
                    수정하기
                  </button>

                  <button
                    onClick={handleDelete}
                    className="px-4 py-2 rounded-lg bg-red-600 text-white font-medium hover:bg-red-700 transition"
                  >
                    삭제하기
                  </button>
                </div>
              ) : (
                <form onSubmit={handleUpdate} className="space-y-3">
                  <div>
                    <label className="text-xs">제목</label>
                    <input
                      className="w-full border rounded px-3 py-2 text-sm"
                      value={editTitle}
                      onChange={(e) => setEditTitle(e.target.value)}
                    />
                  </div>

                  <div>
                    <label className="text-xs">설명</label>
                    <textarea
                      className="w-full border rounded px-3 py-2 text-sm h-24"
                      value={editDescription}
                      onChange={(e) => setEditDescription(e.target.value)}
                    />
                  </div>

                  <div>
                    <label className="text-xs">가격</label>
                    <input
                      className="w-full border rounded px-3 py-2 text-sm"
                      value={editPrice}
                      onChange={(e) => setEditPrice(e.target.value)}
                    />
                  </div>

                  <div className="flex gap-3">
                    <button
                      type="submit"
                      className="px-4 py-2 bg-black text-white rounded hover:bg-gray-900 transition"
                    >
                      수정 저장
                    </button>
                    <button
                      type="button"
                      onClick={() => setIsEditing(false)}
                      className="px-4 py-2 border rounded hover:bg-gray-100 transition"
                    >
                      취소
                    </button>
                  </div>
                </form>
              )}
            </>
          )}
        </div>
      </div>
    </main>
  )
}
