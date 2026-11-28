/**
 * Coordinates for the cities the team actually lives in.
 *
 * The team map lists everyone, whether or not they allowed GPS. When nobody's
 * device has ever given a position, the city typed on their profile is the
 * next best answer, and this table turns "Lahore" into a pin without a
 * third-party geocoder. City-level only, same as the IP fallback.
 */
const CITIES = {
  islamabad: [33.6844, 73.0479, 'Pakistan'],
  rawalpindi: [33.5651, 73.0169, 'Pakistan'],
  lahore: [31.5204, 74.3587, 'Pakistan'],
  karachi: [24.8607, 67.0011, 'Pakistan'],
  // The team is Pakistan-based, so this is Hyderabad, Sindh — not India.
  hyderabad: [25.396, 68.3578, 'Pakistan'],
  faisalabad: [31.4504, 73.135, 'Pakistan'],
  multan: [30.1575, 71.5249, 'Pakistan'],
  peshawar: [34.0151, 71.5249, 'Pakistan'],
  quetta: [30.1798, 66.975, 'Pakistan'],
  sialkot: [32.4945, 74.5229, 'Pakistan'],
  gujranwala: [32.1877, 74.1945, 'Pakistan'],
  sargodha: [32.0836, 72.6711, 'Pakistan'],
  bahawalpur: [29.3956, 71.6836, 'Pakistan'],
  sukkur: [27.7052, 68.8574, 'Pakistan'],
  abbottabad: [34.1688, 73.2215, 'Pakistan'],
  'wah cantt': [33.7715, 72.7511, 'Pakistan'],
  gujrat: [32.5731, 74.0789, 'Pakistan'],
  'dera ghazi khan': [30.0459, 70.6403, 'Pakistan'],
  mardan: [34.2015, 72.0504, 'Pakistan'],
  dubai: [25.2048, 55.2708, 'United Arab Emirates'],
  'abu dhabi': [24.4539, 54.3773, 'United Arab Emirates'],
  'los angeles': [34.0522, -118.2437, 'United States'],
  chino: [34.0122, -117.6889, 'United States'],
  london: [51.5072, -0.1276, 'United Kingdom'],
};

/** "Islamabad,Pakistan" / "lahore" / "Lahore, PK" → { lat, lng, country } or null. */
export function cityPosition(text) {
  if (!text) return null;
  const parts = String(text).split(',').map((s) => s.trim().toLowerCase()).filter(Boolean);
  for (const part of parts) {
    const hit = CITIES[part];
    if (hit) return { lat: hit[0], lng: hit[1], country: hit[2] };
  }
  return null;
}
