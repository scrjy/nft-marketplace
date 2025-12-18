'use client'

import { FormEvent, useEffect, useRef, useState } from 'react'
import { useRouter, useSearchParams } from 'next/navigation'
import { db } from '@/lib/firebase'
import {
  addDoc,
  collection,
  doc,
  getDoc,
  setDoc,
  serverTimestamp,
} from 'firebase/firestore'
import { useAuth } from '@/components/AuthProvider'
import { connectWallet } from '@/lib/eth'

import { mintNFT, isApprovedForAll, setApprovalForAll } from '@/lib/nft'
import { listNFT } from '@/lib/market'

type UploadState = 'idle' | 'uploading' | 'saving' | 'done' | 'error'

export default function NewListingClient() {
  const router = useRouter()
  const params = useSearchParams()
  const { user } = useAuth()

  const sellMode = params.get('sell') === '1'
  const sellTokenIdParam = params.get('tokenId')

  const [imageFile, setImageFile] = useState<File | null>(null)
  const [imagePreview, setImagePreview] = useState<string | null>(null)

  const [title, setTitle] = useState('')
  const [description, setDescription] = useState('')
  const [price, setPrice] = useState('')

  const [state, setState] = useState<UploadState>('idle')
  const [error, setError] = useState<string | null>(null)

  const [walletAddress, setWalletAddress] = useState<string>('')
  const fileInputRef = useRef<HTMLInputElement | null>(null)

  // ✅ sellMode일 때 사용할 “기존 NFT 정보”
  const [sellTokenURI, setSellTokenURI] = useState<string>('')
  const [sellImageUrl, setSellImageUrl] = useState<string>('')

  // 🔥 페이지 들어오면 MetaMask 자동 연결
  useEffect(() => {
    async function loadWallet() {
      try {
        const addr = await connectWallet()
        if (addr) setWalletAddress(addr)
      } catch (e) {
        console.log('지갑 자동 연결 실패:', e)
      }
    }
    loadWallet()
  }, [])

  // ✅ sellMode면 Firestore에서 해당 tokenId NFT 정보를 불러와 이미지 자동 채우기
  useEffect(() => {
    if (!sellMode) return
    if (!user) return
    if (!sellTokenIdParam) return

    async function loadSellNFT() {
      try {
        const tokenIdNum = Number(sellTokenIdParam)
        if (Number.isNaN(tokenIdNum)) return

        // ✅ Firestore: users/{uid}/nfts/{tokenId}
        const nftRef = doc(db, `users/${user!.uid}/nfts/${tokenIdNum}`)
        const snap = await getDoc(nftRef)

        if (!snap.exists()) {
          setError(
            '해당 NFT 정보를 Firestore에서 찾지 못했습니다. (민팅/구매 후 nfts 저장 로직 확인)'
          )
          return
        }

        const data = snap.data() as any
        const img = String(data.imageUrl ?? '')
        const uri = String(data.tokenURI ?? '')

        setSellImageUrl(img)
        setSellTokenURI(uri)

        // 화면 이미지 자동 채우기
        setImagePreview(img || null)

        // sellMode에서는 파일 업로드를 안 씀
        setImageFile(null)
      } catch (e) {
        console.error(e)
        setError('판매용 NFT 정보를 불러오는데 실패했습니다.')
      }
    }

    loadSellNFT()
  }, [sellMode, sellTokenIdParam, user])

  const handleButtonClick = () => fileInputRef.current?.click()

  const handleFileChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0] ?? null
    setImageFile(file)
    if (file) setImagePreview(URL.createObjectURL(file))
  }

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault()
    setError(null)

    if (!user) return setError('로그인해야 작품을 등록할 수 있습니다.')

    // 지갑이 비어있으면 submit 시점에도 한 번 더 연결 시도
    let addr = walletAddress
    if (!addr) {
      try {
        addr = await connectWallet()
        setWalletAddress(addr)
      } catch {}
    }
    if (!addr) return setError('MetaMask 지갑이 연결되어야 합니다.')

    if (!title.trim()) return setError('제목을 입력하세요.')

    try {
      setState('uploading')

      const NFT_ADDRESS = process.env.NEXT_PUBLIC_NFT_ADDRESS
      const MARKET_ADDRESS = process.env.NEXT_PUBLIC_MARKET_ADDRESS

      if (!NFT_ADDRESS) throw new Error('NEXT_PUBLIC_NFT_ADDRESS가 없습니다.')
      if (!MARKET_ADDRESS)
        throw new Error('NEXT_PUBLIC_MARKET_ADDRESS가 없습니다.')

      const priceText = price.trim()
      if (!priceText) throw new Error('가격(원)을 입력하세요.')

      // -------------------------------
      // ✅ A) sellMode: 기존 NFT 판매등록 (민팅 X)
      // -------------------------------
      if (sellMode) {
        if (!sellTokenIdParam) throw new Error('tokenId가 없습니다.')
        const tokenId = Number(sellTokenIdParam)
        if (Number.isNaN(tokenId))
          throw new Error('tokenId가 올바르지 않습니다.')

        if (!sellImageUrl || !sellTokenURI) {
          throw new Error(
            '판매용 NFT 이미지/tokenURI가 없습니다. (Firestore 저장 확인)'
          )
        }

        setState('saving')

        // 1) approve (NFT → marketplace) ✅ 처음만 메타마스크 뜸
        const approved = await isApprovedForAll(
          NFT_ADDRESS,
          addr,
          MARKET_ADDRESS
        )
        if (!approved) {
          await setApprovalForAll(NFT_ADDRESS, MARKET_ADDRESS, true)
        }

        // 2) list (판매등록) ✅ 메타마스크 뜸
        const { listingId } = await listNFT(
          MARKET_ADDRESS,
          NFT_ADDRESS,
          tokenId,
          priceText
        )

        if (listingId === null || listingId === undefined) {
          throw new Error(
            'marketListingId 추출 실패 (listNFT 로직/컨트랙트 확인 필요)'
          )
        }

        // 3) Firestore listings 저장
        await addDoc(collection(db, 'listings'), {
          title: title.trim(),
          description: description.trim(),
          price: Number(priceText) || 0, // “원” 단위 숫자
          imageURI: sellImageUrl, // UI 표시용
          tokenURI: sellTokenURI, // NFT 메타데이터 URI
          tokenId, // ✅ 기존 NFT tokenId
          marketListingId: listingId,
          ownerUid: user.uid,
          ownerName: user.displayName ?? null,
          ownerAddress: addr,
          sold: false,
          createdAt: serverTimestamp(),
        })

        setState('done')
        alert('판매 등록 완료!')
        router.push('/')
        return
      }

      // -------------------------------
      // ✅ B) 일반 모드: 신규 작품 등록 = 매번 민팅 + 판매등록까지
      // -------------------------------
      if (!imageFile) return setError('이미지를 업로드해야 합니다.')

      // 1) /api/ipfs 업로드 (메타마스크 X)
      const form = new FormData()
      form.append('image', imageFile)
      form.append('title', title.trim())
      form.append('description', description.trim())
      form.append('price', priceText)

      const res = await fetch('/api/ipfs', { method: 'POST', body: form })
      const data = await res.json()
      if (!res.ok) throw new Error(data.error || 'IPFS 업로드 실패')

      const imageURI = data.imageURI
      const tokenURI = data.tokenURI

      setState('saving')

      // 2) 민팅 ✅ 메타마스크 뜸
      const { receipt: mintReceipt, tokenId } = await mintNFT(
        NFT_ADDRESS,
        tokenURI
      )
      if (tokenId === null || tokenId === undefined) {
        throw new Error('민팅 tokenId 추출 실패')
      }

      // ✅ 민팅한 NFT는 내 보유 NFT(Firestore)에도 저장 (sellMode에서 바로 불러오게)
      await setDoc(
        doc(db, `users/${user.uid}/nfts/${tokenId}`),
        {
          tokenId,
          tokenURI,
          imageUrl: imageURI,
          mintedAt: serverTimestamp(),
          mintTxHash: mintReceipt.hash ?? null,
        },
        { merge: true }
      )

      // 3) approve (NFT → marketplace) ✅ 처음만 메타마스크 뜸
      const approved = await isApprovedForAll(NFT_ADDRESS, addr, MARKET_ADDRESS)
      if (!approved) {
        await setApprovalForAll(NFT_ADDRESS, MARKET_ADDRESS, true)
      }

      // 4) list (판매등록) ✅ 메타마스크 뜸
      const { listingId } = await listNFT(
        MARKET_ADDRESS,
        NFT_ADDRESS,
        tokenId,
        priceText
      )

      if (listingId === null || listingId === undefined) {
        throw new Error(
          'marketListingId 추출 실패 (listNFT 로직/컨트랙트 확인 필요)'
        )
      }

      // 5) Firestore listings 저장
      await addDoc(collection(db, 'listings'), {
        title: title.trim(),
        description: description.trim(),
        price: Number(priceText) || 0,
        imageURI,
        tokenURI,
        tokenId,
        marketListingId: listingId,
        ownerUid: user.uid,
        ownerName: user.displayName ?? null,
        ownerAddress: addr,
        sold: false,
        createdAt: serverTimestamp(),
      })

      setState('done')

      // reset
      setTitle('')
      setDescription('')
      setPrice('')
      setImageFile(null)
      setImagePreview(null)

      alert('민팅 + 판매등록 완료!')
      router.push('/')
    } catch (err: any) {
      console.error(err)
      setState('error')
      setError(err?.message || '등록 실패')
    }
  }

  return (
    <main className="max-w-3xl mx-auto px-6 py-10">
      <header className="mb-8 flex items-center justify-between">
        <h1 className="text-2xl font-bold">
          {sellMode ? 'NFT 판매 등록' : '작품 등록'}
        </h1>
        <a href="/" className="text-sm underline">
          메인으로
        </a>
      </header>

      {/* MetaMask 지갑 표시 */}
      <div className="mb-4">
        {walletAddress ? (
          <p className="text-sm text-green-600">
            지갑 연결됨: {walletAddress.slice(0, 6)}...{walletAddress.slice(-4)}
          </p>
        ) : (
          <button
            type="button"
            className="px-4 py-2 bg-orange-500 text-white rounded"
            onClick={async () => {
              const a = await connectWallet()
              setWalletAddress(a)
            }}
          >
            MetaMask 지갑 연결
          </button>
        )}
      </div>

      <form onSubmit={handleSubmit} className="space-y-6">
        {/* 이미지 업로드 / 미리채움 */}
        <div>
          <label className="block text-sm mb-1">작품 이미지 *</label>

          {!sellMode && (
            <>
              <input
                ref={fileInputRef}
                type="file"
                accept="image/*"
                className="hidden"
                onChange={handleFileChange}
                title="작품 이미지를 업로드하세요"
              />
              <button
                type="button"
                onClick={handleButtonClick}
                className="px-4 py-2 mb-2 bg-violet-700 text-white text-sm rounded-md"
              >
                이미지 선택하기
              </button>
            </>
          )}

          {sellMode && (
            <p className="text-xs text-gray-500 mb-2">
              보유 NFT 이미지를 자동으로 불러왔습니다. (이미지는 변경할 수
              없습니다)
            </p>
          )}

          {imagePreview ? (
            <img
              src={imagePreview}
              alt="preview"
              className="w-40 h-40 object-cover rounded border mt-2"
            />
          ) : (
            <p className="text-xs text-gray-400 mt-2">이미지가 없습니다.</p>
          )}
        </div>

        {/* 제목 */}
        <div>
          <label className="block text-sm mb-1">제목 *</label>
          <input
            className="w-full border rounded-md px-3 py-2 text-sm"
            value={title}
            onChange={(e) => setTitle(e.target.value)}
            placeholder="작품 제목"
            title="작품 제목 입력"
          />
        </div>

        {/* 설명 */}
        <div>
          <label className="block text-sm mb-1">설명</label>
          <textarea
            className="w-full border rounded-md px-3 py-2 text-sm h-24"
            value={description}
            onChange={(e) => setDescription(e.target.value)}
            placeholder="작품 설명"
            title="작품 설명 입력"
          />
        </div>

        {/* 가격 */}
        <div>
          <label className="block text-sm mb-1">가격 (원 / ERC-20)</label>
          <input
            className="w-full border rounded-md px-3 py-2 text-sm"
            value={price}
            onChange={(e) => setPrice(e.target.value)}
            placeholder="예: 1,000,000"
            title="판매 가격 입력"
          />
        </div>

        {error && <p className="text-sm text-red-600">{error}</p>}

        <button
          type="submit"
          disabled={state === 'uploading' || state === 'saving'}
          className="px-4 py-2 rounded-md bg-black text-white text-sm"
        >
          {state === 'uploading'
            ? sellMode
              ? '처리 중...'
              : 'IPFS 업로드 중...'
            : state === 'saving'
            ? '민팅/판매등록 중...'
            : sellMode
            ? '판매 등록'
            : '등록'}
        </button>
      </form>
    </main>
  )
}
