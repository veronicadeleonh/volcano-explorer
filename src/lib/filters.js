// Which volcanoes the filter panel is currently showing. This mirrors the
// filters the map applies (Map.jsx), so the "Showing X of Y" line always
// matches what is drawn.

// Eruption dates in the dataset are year-only, so "6 months" and "1 year" are
// approximated at year granularity: 6m -> this calendar year, 1y -> this year
// or last. null means no recency filter.
export const recencyCutoff = (recency, year = new Date().getFullYear()) =>
  recency === '6m' ? year : recency === '1y' ? year - 1 : null

export function matchesLayers(volcano, layers) {
  if (!layers[`type${volcano.type}`]) return false
  if (volcano.status.includes('Active')) {
    if (!layers.showActive) return false
    const cutoff = recencyCutoff(layers.recencyFilter)
    return cutoff === null || volcano.last_eruption >= cutoff
  }
  // The Last eruption filter only applies to Active volcanoes.
  return layers.showDormant
}
