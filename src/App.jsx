import { useState, useEffect, useCallback, useRef, useMemo } from 'react'
import { Analytics } from '@vercel/analytics/react'
import Map from './components/Map'
import SearchBar from './components/SearchBar'
import VolcanoPanel from './components/VolcanoPanel'
import { VolcanoFilters, GeoLayers } from './components/LayerControls'
import CountryPanel from './components/CountryPanel'
import CompareBar from './components/CompareBar'
import { sfx } from './lib/sound'
import { boundsForVolcanoes } from './lib/motion'
import { COUNTRY_BOUNDS } from './data/countryBounds'
import CompareModal from './components/CompareModal'
import PlateModal from './components/PlateModal'
import TokenGate from './components/TokenGate'
import WelcomeModal from './components/WelcomeModal'
import FeedbackDialog from './components/FeedbackDialog'
import { hasSeenWelcome } from './lib/welcomeSeen'
import { track } from './lib/analytics'
import { pathFor, titleFor, parsePath } from './lib/routes'
import { matchesLayers } from './lib/filters'
import './App.css'

const HOME_TITLE = document.title

// Camera target for a whole country: its own extent (so it's centred as a
// whole, not just its volcanoes), or its volcanoes if it isn't in the table.
function countryFlyTarget(country) {
  const box = COUNTRY_BOUNDS[country.name]
  const bounds = box ? [[box[0], box[1]], [box[2], box[3]]] : boundsForVolcanoes(country.volcanoes)
  return bounds ? { bounds } : null
}

const DEFAULT_LAYERS = {
  boundaries: true, ringOfFire: true,
  showActive: true, showDormant: true,
  recencyFilter: 'all', // 'all' | '6m' | '1y'
  typeStratovolcano: true, typeCaldera: true, typeShield: true, typeSubmarine: true,
}

export default function App() {
  const [volcanoes, setVolcanoes]           = useState([])
  const [selected, setSelected]             = useState(null)
  const [selectedCountry, setSelectedCountry] = useState(null)
  const [flyTo, setFlyTo]         = useState(null)
  // Mobile only: which collapsible layer panel is open ('volcanoes' | 'geo' | null); opening one closes the other.
  const [mobilePanel, setMobilePanel] = useState(null)
  const [feedbackOpen, setFeedbackOpen] = useState(false)
  const [welcomeOpen, setWelcomeOpen] = useState(() => !hasSeenWelcome()) // first visit, or reopened with the help button
  const [layers, setLayers]       = useState(DEFAULT_LAYERS)
  const [token, setToken]         = useState(
    () => import.meta.env.VITE_MAPBOX_TOKEN || localStorage.getItem('mapbox_token') || ''
  )

  // ── compare state ─────────────────────────────────────────────────────────
  const [compareMode, setCompareMode] = useState(false)
  const [compareList, setCompareList] = useState([])
  const [compareOpen, setCompareOpen] = useState(false)

  // ── tectonic plate detail modal ───────────────────────────────────────────
  const [selectedPlate, setSelectedPlate] = useState(null) // { name, side } | null
  const [plateArrowPoint, setPlateArrowPoint] = useState(null) // modal's measured arrow tip -- feeds the map connector line

  // ── deep links (src/lib/routes.js) ────────────────────────────────────────
  // Every panel has its own URL. The URL is read once when the data arrives
  // and again on Back/Forward; after that, what's on screen drives the URL.
  const volcanoesRef = useRef([])
  const urlSynced = useRef(false)
  const [urlReady, setUrlReady] = useState(false)

  const applyRoute = useCallback((route) => {
    setSelectedPlate(route.kind === 'plate' ? { name: route.plateName, side: 'right' } : null)
    setPlateArrowPoint(null)
    setSelected(route.kind === 'volcano' ? route.volcano : null)
    setSelectedCountry(route.kind === 'country' ? route.country : null)
    if (route.kind === 'compare') {
      setCompareMode(true)
      setCompareList(route.volcanoes)
      setCompareOpen(true)
    } else {
      setCompareOpen(false)
      if (route.kind === 'volcano' || route.kind === 'country') { setCompareMode(false); setCompareList([]) }
    }
    if (route.kind === 'volcano') setFlyTo({ lon: route.volcano.lon, lat: route.volcano.lat })
    if (route.kind === 'country') {
      const target = countryFlyTarget(route.country)
      if (target) setFlyTo(target)
    }
  }, [])

  useEffect(() => {
    fetch('/data/volcanoes.json').then(r => r.json()).then((data) => {
      volcanoesRef.current = data
      setVolcanoes(data)
      applyRoute(parsePath(window.location.pathname, data))
      setUrlReady(true)
    })
  }, [applyRoute])

  useEffect(() => {
    const onPop = () => applyRoute(parsePath(window.location.pathname, volcanoesRef.current))
    window.addEventListener('popstate', onPop)
    return () => window.removeEventListener('popstate', onPop)
  }, [applyRoute])

  // Filter panel: how many volcanoes of each type exist, and how many the
  // current filters leave on the map.
  const typeCounts = useMemo(() => {
    const counts = {}
    for (const v of volcanoes) counts[v.type] = (counts[v.type] ?? 0) + 1
    return counts
  }, [volcanoes])
  const visibleCount = useMemo(() => volcanoes.filter((v) => matchesLayers(v, layers)).length, [volcanoes, layers])

  // What's visible right now. While comparing, the volcano and country panels
  // are hidden, so they don't count.
  const routeState = {
    compareVolcanoes: compareOpen ? compareList : null,
    plateName: selectedPlate?.name,
    volcano: compareMode ? null : selected,
    country: compareMode ? null : selectedCountry,
  }
  const routePath = pathFor(routeState)
  const routeTitle = titleFor(routeState) ?? HOME_TITLE
  useEffect(() => {
    if (!urlReady) return
    if (window.location.pathname !== routePath) {
      // the first sync only tidies the address the visitor arrived with
      if (urlSynced.current) window.history.pushState(null, '', routePath)
      else window.history.replaceState(null, '', routePath)
    }
    urlSynced.current = true
    document.title = routeTitle
  }, [routePath, routeTitle, urlReady])

  const handleSaveToken = (t) => {
    localStorage.setItem('mapbox_token', t)
    setToken(t)
  }

  const handleAddToCompare = useCallback((volcano) => {
    // sound lives out here, not inside the state updater (StrictMode runs
    // updaters twice, which would play it twice)
    if (compareList.find(v => v.id === volcano.id)) sfx.compareRemove()
    else if (compareList.length >= 3) sfx.compareFull()
    else sfx.compareAdd(compareList.length + 1)
    setCompareList(prev => {
      if (prev.find(v => v.id === volcano.id)) return prev.filter(v => v.id !== volcano.id)
      if (prev.length >= 3) return prev
      return [...prev, volcano]
    })
  }, [compareList])

  const handleToggleCompareMode = useCallback(() => {
    sfx.compareMode(!compareMode)
    if (compareMode) { setCompareList([]); setCompareOpen(false) }
    setCompareMode(!compareMode)
  }, [compareMode])

  // Volcano and plate selection are mutually exclusive -- opening one always
  // closes the other, in every path (search, map click, compare mode).
  const handleSelect = (volcano) => {
    setSelectedPlate(null)
    setPlateArrowPoint(null)
    if (compareMode && volcano) {
      handleAddToCompare(volcano)
      if (volcano) setFlyTo({ lon: volcano.lon, lat: volcano.lat })
      return
    }
    setSelected(volcano)
    setSelectedCountry(null)
    if (volcano) { track('volcano_opened', { name: volcano.name }); setFlyTo({ lon: volcano.lon, lat: volcano.lat }) }
  }

  const handleCountryClick = useCallback((country) => {
    if (compareMode) return
    setSelectedPlate(null)
    setPlateArrowPoint(null)
    setSelectedCountry(country ?? null)
    setSelected(null)
  }, [compareMode])

  // Picking a country from the search box also takes the camera there
  // (clicking it on the map doesn't -- you're already looking at it).
  const handleSearchCountry = useCallback((country) => {
    handleCountryClick(country)
    if (!country) return
    const target = countryFlyTarget(country)
    if (target) setFlyTo(target)
  }, [handleCountryClick])

  const handleToggleLayer = useCallback((id) => {
    track('layer_toggled', { layer: id })
    setLayers(prev => {
      const next = { ...prev, [id]: !prev[id] }
      if (id === 'showActive' && !next.showActive) next.recencyFilter = 'all'
      return next
    })
  }, [])

  const handleSetRecency = useCallback((recencyFilter) => {
    track('layer_toggled', { layer: 'recency' })
    setLayers(prev => ({ ...prev, recencyFilter }))
  }, [])

  // Clicking the same plate label again closes the modal (and, via Map.jsx's
  // selectedPlate effect, zooms the camera back in). The panel always opens on
  // the right, vertically centered, and the dashed line drawn by PlateLabels
  // points back at the plate itself instead of a little modal arrow. Also
  // closes the volcano/country panel -- only one of the three can be open at
  // a time.
  const handlePlateClick = useCallback((name) => {
    track('plate_clicked')
    setSelected(null)
    setSelectedCountry(null)
    setSelectedPlate(prev => {
      if (prev?.name === name) {
        setPlateArrowPoint(null)
        return null
      }
      return { name, side: 'right' }
    })
  }, [])

  if (!token) return <main><TokenGate onSave={handleSaveToken} /></main>

  return (
    <main className="app">
      <h1 className="sr-only">Volcano Explorer: interactive 3D globe of the world's volcanoes</h1>
      <WelcomeModal open={welcomeOpen} onClose={() => setWelcomeOpen(false)} />
      {/* DOM order = keyboard Tab order (WCAG 2.4.3), following the visual reading
          order, left→right and top→bottom: volcano filters → search → compare →
          map (+ its zoom/sound/logo controls) → geological layers → panels →
          credits. Everything is absolutely positioned, so this doesn't change the
          layout. */}
      <VolcanoFilters
        layers={layers}
        typeCounts={typeCounts}
        visibleCount={visibleCount}
        totalCount={volcanoes.length}
        onToggle={handleToggleLayer}
        onSetRecency={handleSetRecency}
        open={mobilePanel === 'volcanoes'}
        onToggleOpen={() => setMobilePanel(p => p === 'volcanoes' ? null : 'volcanoes')}
      />
      <SearchBar
        volcanoes={volcanoes}
        onSelect={handleSelect}
        onSelectCountry={handleSearchCountry}
        selected={compareMode ? null : selected}
        compareMode={compareMode}
        onToggleCompare={handleToggleCompareMode}
      />
      {compareMode && (
        <CompareBar
          compareList={compareList}
          volcanoes={volcanoes}
          onAdd={handleAddToCompare}
          onRemove={(id) => { sfx.compareRemove(); setCompareList(prev => prev.filter(v => v.id !== id)) }}
          onOpen={() => { track('compare_opened'); sfx.compareOpen(); setCompareOpen(true) }}
          onCancel={handleToggleCompareMode}
        />
      )}
      <Map
        token={token}
        volcanoes={volcanoes}
        selected={compareMode ? null : selected}
        compareList={compareList}
        onSelect={handleSelect}
        onCountryClick={handleCountryClick}
        activeCountry={selectedCountry}
        flyTo={flyTo}
        layers={layers}
        selectedPlate={selectedPlate}
        onPlateClick={handlePlateClick}
        modalArrowPoint={plateArrowPoint}
        onHelp={() => { track('welcome_opened'); setWelcomeOpen(true) }}
        onFeedback={() => { track('feedback_opened'); setFeedbackOpen(true) }}
      />
      <GeoLayers
        layers={layers}
        onToggle={handleToggleLayer}
        onPlateClick={handlePlateClick}
        selectedPlateName={selectedPlate?.name}
        open={mobilePanel === 'geo'}
        onToggleOpen={() => setMobilePanel(p => p === 'geo' ? null : 'geo')}
      />
      {!compareMode && selected && (
        <VolcanoPanel key={selected.id} volcano={selected} onClose={() => setSelected(null)} />
      )}
      {!compareMode && !selected && selectedCountry && (
        <CountryPanel
          country={selectedCountry}
          onClose={() => setSelectedCountry(null)}
          onSelectVolcano={handleSelect}
        />
      )}
      {compareOpen && (
        <CompareModal
          volcanoes={compareList}
          onClose={() => { sfx.compareClose(); setCompareOpen(false) }}
        />
      )}
      {selectedPlate && (
        <PlateModal
          key={selectedPlate.name}
          plateName={selectedPlate.name}
          side={selectedPlate.side}
          onArrowPositioned={setPlateArrowPoint}
          onClose={() => { setSelectedPlate(null); setPlateArrowPoint(null) }}
        />
      )}
      {feedbackOpen && <FeedbackDialog onClose={() => setFeedbackOpen(false)} />}
      <div className="app-attribution">
        <span className="app-attribution-line">
          By <a href="https://veronicadeleonh.de" target="_blank" rel="noopener noreferrer">Verónica De León Hernández</a>
        </span>
        <span className="app-attribution-sep" aria-hidden="true">·</span>
        <span className="app-attribution-line">
          Data: <a href="https://volcano.si.edu" target="_blank" rel="noopener noreferrer">GVP / Smithsonian</a>,{' '}
          <a href="https://en.wikipedia.org" target="_blank" rel="noopener noreferrer">Wikipedia</a>,{' '}
          <a href="https://github.com/fraxen/tectonicplates" target="_blank" rel="noopener noreferrer">PB2002</a>
        </span>
        <span className="app-attribution-sep" aria-hidden="true">·</span>
        <span className="app-attribution-line">
          Map: <a href="https://www.mapbox.com/about/maps/" target="_blank" rel="noopener noreferrer">© Mapbox</a>,{' '}
          <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noopener noreferrer">© OpenStreetMap</a>
        </span>
      </div>
      <Analytics />
    </main>
  )
}
