'use client'

import { Suspense, useEffect, useMemo, useState } from 'react'
import { useSearchParams } from 'next/navigation'
import ProductCard, { type Product } from '@/components/ProductCard'
import { claimToken } from '@/lib/token'

function HomeContent() {
  const params = useSearchParams()

  const rawQuery = (params.get('q') ?? '').toLowerCase().trim()
  const normalizedQuery = rawQuery.replace(/\s+/g, '')

  const [items, setItems] = useState<Product[]>([])
  const [loading, setLoading] = useState(true)

  // ✅ 토큰 드랍 UI용 상태
  const [claiming, setClaiming] = useState(false)

  useEffect(() => {
    async function load() {
      const res = await fetch('/api/listings')
      const data = await res.json()
      setItems(data)
      setLoading(false)
    }
    load()
  }, [])

  const filtered = useMemo(() => {
    if (!normalizedQuery) return items
    return items.filter((p) => {
      const name = (p.name ?? '').toLowerCase()
      const hitOriginal = name.includes(rawQuery)
      const normalizedName = name.replace(/\s+/g, '')
      const hitNoSpace = normalizedName.includes(normalizedQuery)
      return hitOriginal || hitNoSpace
    })
  }, [items, rawQuery, normalizedQuery])

  // ✅ 토큰 받기 버튼 핸들러
  const onClaim = async () => {
    try {
      setClaiming(true)
      const tokenAddress = process.env.NEXT_PUBLIC_TOKEN_ADDRESS!
      await claimToken(tokenAddress)
      alert('토큰 지급 완료!')
    } catch (e: any) {
      alert(e?.message ?? '토큰 지급 실패')
    } finally {
      setClaiming(false)
    }
  }

  return (
    <section className="py-10">
      <div className="max-w-[1100px] mx-auto px-4">
        <div className="mb-6 flex items-center gap-3">
          <button
            onClick={onClaim}
            disabled={claiming}
            className="px-4 py-2 rounded bg-black text-white disabled:opacity-50"
          >
            {claiming ? '지급 중...' : '토큰 받기 (1,000 원)'}
          </button>
          <p className="text-sm text-gray-500">
            * 토큰은 마켓에서 구매 결제에 사용됩니다.
          </p>
        </div>

        {loading ? (
          <p className="text-gray-500">불러오는 중...</p>
        ) : filtered.length === 0 ? (
          <p className="text-gray-500">검색 결과가 없습니다.</p>
        ) : (
          <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-5 gap-6">
            {filtered.map((p) => (
              <ProductCard key={p.id} {...p} />
            ))}
          </div>
        )}
      </div>
    </section>
  )
}

export default function Page() {
  return (
    <Suspense
      fallback={
        <div className="min-h-screen flex items-center justify-center">
          로딩 중...
        </div>
      }
    >
      <HomeContent />
    </Suspense>
  )
}
