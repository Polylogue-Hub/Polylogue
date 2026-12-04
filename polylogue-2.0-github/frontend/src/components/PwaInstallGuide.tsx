import { useEffect, useState } from 'react'
import { Icon } from './Icon'

interface BeforeInstallPromptEvent extends Event {
  prompt(): Promise<void>
  userChoice: Promise<{ outcome: 'accepted' | 'dismissed' }>
}

const OPEN_COUNT_KEY = 'polylogue.openCount.v1'
const DISMISS_UNTIL_KEY = 'polylogue.a2hsDismissUntil.v1'

let recordedThisBoot = false
export function recordAppOpen(): number {
  try {
    const cur = Number(localStorage.getItem(OPEN_COUNT_KEY) || '0') || 0
    if (recordedThisBoot) return cur
    recordedThisBoot = true
    const next = cur + 1
    localStorage.setItem(OPEN_COUNT_KEY, String(next))
    return next
  } catch {
    return 2
  }
}

function isStandalone(): boolean {
  if (typeof window === 'undefined') return false
  return window.matchMedia?.('(display-mode: standalone)').matches || (navigator as { standalone?: boolean }).standalone === true
}

function isIosSafari(): boolean {
  if (typeof navigator === 'undefined') return false
  const ua = navigator.userAgent
  const ios = /iPad|iPhone|iPod/.test(ua) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1)
  return ios && /Safari/.test(ua) && !/CriOS|FxiOS|EdgiOS/.test(ua)
}

/**
 * “添加到主屏幕”引导：
 * 仅在第二次及以上打开且未处于 standalone 模式时展示；
 * iPhone / iPad Safari 明确说明 iOS 16.4+ 及从主屏幕打开才能收到网页推送的前提。
 */
export function PwaInstallGuide({ forceShow = false }: { forceShow?: boolean }) {
  const [deferred, setDeferred] = useState<BeforeInstallPromptEvent | null>(null)
  const [show, setShow] = useState(false)
  const [iosGuideOpen, setIosGuideOpen] = useState(false)
  const ios = isIosSafari()

  useEffect(() => {
    const opens = recordAppOpen()
    if (isStandalone()) return
    const dismissUntil = Number(localStorage.getItem(DISMISS_UNTIL_KEY) || '0') || 0
    if (forceShow || (opens >= 2 && Date.now() > dismissUntil)) {
      setShow(true)
    }
    const onPrompt = (e: Event) => {
      e.preventDefault()
      setDeferred(e as BeforeInstallPromptEvent)
    }
    window.addEventListener('beforeinstallprompt', onPrompt)
    return () => window.removeEventListener('beforeinstallprompt', onPrompt)
  }, [forceShow])

  if (!show || isStandalone()) return null

  function dismissLater() {
    try {
      localStorage.setItem(DISMISS_UNTIL_KEY, String(Date.now() + 7 * 86400_000))
    } catch { /* ignore */ }
    setShow(false)
  }

  async function installNow() {
    if (deferred) {
      await deferred.prompt()
      await deferred.userChoice
      setDeferred(null)
      setShow(false)
    } else {
      setIosGuideOpen(true)
    }
  }

  return (
    <>
      <div className="card tight pwa-banner" style={{ borderColor: 'color-mix(in srgb, var(--pri) 45%, var(--border))' }}>
        <div className="row wrap">
          <div style={{ width: 38, height: 38, borderRadius: 10, background: 'var(--pri-soft)', color: 'var(--pri)', display: 'grid', placeItems: 'center', flex: 'none' }}>
            <Icon name="install" size={18} />
          </div>
          <div className="grow" style={{ minWidth: 180 }}>
            <b style={{ fontSize: 13.5 }}>添加到主屏幕，像原生 App 一样审批与协作</b>
            <p className="faint" style={{ fontSize: 12 }}>
              {ios
                ? 'iPhone / iPad（需 iOS 16.4+）：只有从主屏幕打开才能开启网页推送通知。'
                : '安装界面外壳，秒开工作台；不缓存代码与 API 敏感数据。'}
            </p>
          </div>
          <div className="row">
            <button className="btn btn-quiet sm" onClick={dismissLater}>以后再说</button>
            <button className="btn btn-pri sm" onClick={installNow}>
              {deferred ? '立即安装' : '查看步骤'}
            </button>
          </div>
        </div>
      </div>

      {iosGuideOpen && (
        <div className="scrim sheet-scrim" onMouseDown={(e) => { if (e.target === e.currentTarget) setIosGuideOpen(false) }}>
          <div className="sheet sheet-drawer" role="dialog" aria-modal="true" aria-labelledby="pwa-ios-title">
            <div className="sheet-handle" aria-hidden />
            <div className="sheet-head">
              <h2 id="pwa-ios-title">添加到主屏幕</h2>
              <button className="icon-btn" onClick={() => setIosGuideOpen(false)} aria-label="关闭"><Icon name="x" /></button>
            </div>
            <div className="sheet-body col gap3">
              <div className="auth-alert warn">
                <Icon name="bell" size={15} />
                <span>iPhone / iPad 需要 <b>iOS 16.4 或更新版本</b>，且<b>必须先添加到主屏幕并从主屏幕图标打开</b>，才能在后续接收网页推送通知。</span>
              </div>
              <ol className="timeline-steps">
                <li className="cur"><span className="tl-dot">1</span><span>在 Safari 底部工具栏点击「分享」图标（方框带向上箭头）</span></li>
                <li className="cur"><span className="tl-dot">2</span><span>向下滑动菜单，点击「添加到主屏幕」</span></li>
                <li className="cur"><span className="tl-dot">3</span><span>点击右上角「添加」，然后从桌面图标打开 Polylogue</span></li>
              </ol>
              <p className="faint" style={{ fontSize: 12 }}>
                桌面端 Chrome / Edge 用户也可直接点击浏览器地址栏右侧的「安装 Polylogue」图标。
              </p>
            </div>
            <div className="sheet-foot">
              <button className="btn btn-pri block" onClick={() => setIosGuideOpen(false)}>我知道了</button>
            </div>
          </div>
        </div>
      )}
    </>
  )
}
