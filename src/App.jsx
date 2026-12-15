import React, { lazy, Suspense } from 'react'
import { BrowserRouter as Router, Routes, Route, matchPath } from 'react-router-dom'
import { AuthProvider } from './contexts/AuthContext'
import { AuctionProvider } from './contexts/AuctionContext'
import { QuotaProvider } from './contexts/QuotaContext'
import { ConnectionAlertProvider } from './contexts/ConnectionAlertContext'
import ScrollToTop from './components/ScrollToTop'
import PageLoader from './components/PageLoader'
import LandingPage from './pages/LandingPage'
import './index.css'

const routes = [
  ['/stats', () => import('./pages/AuctionStats')],
  ['/mini-games', () => import('./features/mini-games/shared/pages/MiniGamesLandingPage')],
  ['/mini-games/cricket-grid', () => import('./features/mini-games/cricket-grid/pages/CricketGridPage')],
  ['/mini-games/higher-or-lower', () => import('./features/mini-games/higher-or-lower/pages/HigherOrLowerPage')],
  ['/mini-games/career-path', () => import('./features/mini-games/career-path/pages/CareerPathPage')],
  ['/mini-games/odd-one-out', () => import('./features/mini-games/odd-one-out/pages/OddOneOutPage')],
  ['/admin', () => import('./pages/AdminPanel')],
  ['/admin/:tab', () => import('./pages/AdminPanel')],
  ['/guide', () => import('./pages/GameGuide')],
  ['/about', () => import('./pages/AboutUs')],
  ['/privacy', () => import('./pages/PrivacyPolicy')],
  ['/terms', () => import('./pages/TermsConditions')],
  ['/credits', () => import('./pages/PhotoCredits')],
  ['/photo-credits', () => import('./pages/PhotoCredits')],
  ['/lobby/:id', () => import('./pages/Lobby')],
  ['/auction/:id', () => import('./pages/AuctionRoom')],
  ['/summary/:id', () => import('./pages/AuctionSummary')],
  ['/tournament/:id', () => import('./pages/Tournament')],
  ['/tournament/:id/live', () => import('./pages/LiveTournament')],
  ['/profile', () => import('./pages/Profile')],
  ['*', () => import('./pages/NotFound')],
].map(([path, load]) => ({ path, load, element: React.createElement(lazy(load)) }))

function preloadLink(event) {
  const link = event.target.closest('a[href]')
  if (!link || link.origin !== window.location.origin || link.target === '_blank' || navigator.connection?.saveData) return
  if (event.type === 'pointerover' && (event.pointerType !== 'mouse' || event.relatedTarget?.closest?.('a') === link)) return
  const route = routes.find(item => item.path !== '*' && matchPath(item.path, link.pathname))
  // A failed speculative load must leave navigation free to retry.
  route?.load().catch(() => {})
}

const promoModules    = import.meta.env.DEV ? import.meta.glob('./pages/PromoGenerator.jsx') : {}
const PromoGenerator  = promoModules['./pages/PromoGenerator.jsx'] ? lazy(promoModules['./pages/PromoGenerator.jsx']) : null


// ── Lazy-loaded heavy modals (defer until after first paint) ──────────────────
const QuotaExceededModal   = lazy(() => import('./components/QuotaExceededModal'))
const ConnectionAlertModal = lazy(() => import('./components/ConnectionAlertModal'))
const FeedbackModal        = lazy(() => import('./components/FeedbackModal'))
const CookieConsent        = lazy(() => import('./components/CookieConsent'))

// ── Minimal fallback — uniform with PageLoader ────────────────────────────────
const PageFallback = () => <PageLoader className="route-loader" />

function App() {
  return (
    <Router>
      <ScrollToTop />
      <QuotaProvider>
        <ConnectionAlertProvider>
          <AuthProvider>
            <AuctionProvider>
              <div className="min-h-screen bg-ipl-dark text-white"
                onPointerOver={preloadLink} onPointerDown={preloadLink} onFocus={preloadLink}>
                {/* Modals are not needed on first paint — lazy load them */}
                <Suspense fallback={null}>
                  <ConnectionAlertModal />
                  <QuotaExceededModal />
                  <FeedbackModal />
                  <CookieConsent />
                </Suspense>

                <Routes>
                  <Route path="/" element={<div className="page-entry"><LandingPage /></div>} />
                  {routes.map(({ path, element }) => (
                    <Route key={path} path={path} element={
                      <Suspense key={path} fallback={<PageFallback />}>
                        <div className="page-entry">{element}</div>
                      </Suspense>
                    } />
                  ))}
                  {import.meta.env.DEV && PromoGenerator && (
                    <Route path="/promo" element={
                      <Suspense fallback={<PageFallback />}><PromoGenerator /></Suspense>
                    } />
                  )}
                </Routes>
              </div>
            </AuctionProvider>
          </AuthProvider>
        </ConnectionAlertProvider>
      </QuotaProvider>
    </Router>
  )
}

export default App
