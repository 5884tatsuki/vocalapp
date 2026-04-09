import { useEffect, useState } from 'react'
import { db } from './firebase'
import {
  collection,
  doc,
  getDocs,
  limit,
  orderBy,
  query,
  writeBatch,
} from 'firebase/firestore'
import './App.css'

type VideoItem = {
  videoId: string
  title: string
  channelTitle: string
  publishedAt: string
  viewCount: number
  thumbnailUrl: string
  url: string
}

const YOUTUBE_API_KEY = import.meta.env.VITE_YOUTUBE_API_KEY

function App() {
  const [videos, setVideos] = useState<VideoItem[]>([])
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [lastUpdated, setLastUpdated] = useState<string | null>(null)
  const [savedCount, setSavedCount] = useState<number | null>(null)

  useEffect(() => {
    loadFirestoreVideos()
  }, [])

  const loadFirestoreVideos = async () => {
    setLoading(true)
    setError(null)

    try {
      const videosCollection = collection(db, 'vocaloid_videos')
      const videosQuery = query(videosCollection, orderBy('viewCount', 'desc'), limit(100))
      const snapshot = await getDocs(videosQuery)
      const loaded = snapshot.docs.map((docSnap) => docSnap.data() as VideoItem)
      setVideos(loaded)
      setLastUpdated(new Date().toLocaleString())
    } catch (err) {
      setError('Firestore からデータの読み込みに失敗しました。')
    } finally {
      setLoading(false)
    }
  }

  const fetchYouTubeVideos = async () => {
    if (!YOUTUBE_API_KEY) {
      setError('VITE_YOUTUBE_API_KEY が .env に設定されていません。')
      return
    }

    setLoading(true)
    setError(null)

    try {
      const fiveMonthsAgo = new Date()
      fiveMonthsAgo.setMonth(fiveMonthsAgo.getMonth() - 5)
      const publishedAfter = fiveMonthsAgo.toISOString()

      let videoIds: string[] = []
      let nextPageToken = ''
      const maxPages = 2

      for (let page = 0; page < maxPages; page += 1) {
        const searchParams = new URLSearchParams({
          key: YOUTUBE_API_KEY,
          part: 'snippet',
          q: 'ボーカロイド',
          type: 'video',
          publishedAfter,
          maxResults: '50',
          order: 'viewCount',
          relevanceLanguage: 'ja',
        })
        if (nextPageToken) {
          searchParams.set('pageToken', nextPageToken)
        }

        const response = await fetch(
          `https://www.googleapis.com/youtube/v3/search?${searchParams.toString()}`
        )
        const data = await response.json()
        if (!response.ok) {
          throw new Error(data.error?.message || 'YouTube API からの取得に失敗しました。')
        }

        const ids = data.items
          ?.map((item: any) => item.id?.videoId)
          .filter(Boolean)
        videoIds.push(...ids)

        if (!data.nextPageToken) {
          break
        }
        nextPageToken = data.nextPageToken
      }

      if (videoIds.length === 0) {
        setError('検索結果が見つかりませんでした。')
        return
      }

      const videoDetails: VideoItem[] = []
      for (let i = 0; i < videoIds.length; i += 50) {
        const idsChunk = videoIds.slice(i, i + 50).join(',')
        const statsParams = new URLSearchParams({
          key: YOUTUBE_API_KEY,
          part: 'snippet,statistics',
          id: idsChunk,
          maxResults: '50',
        })
        const response = await fetch(
          `https://www.googleapis.com/youtube/v3/videos?${statsParams.toString()}`
        )
        const data = await response.json()
        if (!response.ok) {
          throw new Error(data.error?.message || 'YouTube videos.list 取得に失敗しました。')
        }

        const videos = Array.isArray(data.items)
          ? data.items
              .map((item: any) => ({
                videoId: item.id,
                title: item.snippet.title,
                channelTitle: item.snippet.channelTitle,
                publishedAt: item.snippet.publishedAt,
                viewCount: Number(item.statistics.viewCount ?? 0),
                thumbnailUrl: item.snippet.thumbnails?.medium?.url || '',
                url: `https://www.youtube.com/watch?v=${item.id}`,
              }))
              .filter((video: VideoItem) => video.viewCount >= 1000000)
          : []
        videoDetails.push(...videos)
      }

      if (videoDetails.length === 0) {
        throw new Error('再生回数100万回以上の動画が見つかりませんでした。')
      }

      const batch = writeBatch(db)
      videoDetails.forEach((video) => {
        const videoDoc = doc(db, 'vocaloid_videos', video.videoId)
        batch.set(videoDoc, {
          ...video,
          fetchedAt: new Date().toISOString(),
        })
      })
      await batch.commit()

      setVideos(videoDetails)
      setSavedCount(videoDetails.length)
      setLastUpdated(new Date().toLocaleString())
    } catch (err) {
      setError(err instanceof Error ? err.message : 'データ取得に失敗しました。')
    } finally {
      setLoading(false)
    }
  }

  return (
    <div className="app-container">
      <header>
        <h1>ボーカロイド再生回数 100万超え一覧</h1>
        <p>直近5か月以内に公開され、再生回数が100万回を超えた曲を YouTube API から取得し Firestore に保存します。</p>
      </header>

      <div className="actions">
        <button onClick={fetchYouTubeVideos} disabled={loading}>
          {loading ? '取得中...' : 'YouTube から取得して Firestore に保存'}
        </button>
        <button onClick={loadFirestoreVideos} disabled={loading}>
          Firestore から一覧を読み込む
        </button>
      </div>

      {error && <div className="error">エラー: {error}</div>}
      {lastUpdated && <div className="meta">最終更新: {lastUpdated}</div>}
      {savedCount !== null && <div className="meta">Firestore に保存した件数: {savedCount}</div>}

      <section className="video-list">
        {videos.length === 0 ? (
          <p>データがありません。上のボタンで取得してください。</p>
        ) : (
          videos.map((video) => (
            <article key={video.videoId} className="video-card">
              <a href={video.url} target="_blank" rel="noreferrer">
                <img src={video.thumbnailUrl} alt={video.title} />
              </a>
              <div className="video-meta">
                <a href={video.url} target="_blank" rel="noreferrer">
                  <h2>{video.title}</h2>
                </a>
                <p>{video.channelTitle}</p>
                <p>公開日: {new Date(video.publishedAt).toLocaleDateString()}</p>
                <p>再生回数: {video.viewCount.toLocaleString()}</p>
              </div>
            </article>
          ))
        )}
      </section>
    </div>
  )
}

export default App
