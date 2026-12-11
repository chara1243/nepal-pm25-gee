cat > README.md << 'EOF'
# Nepal PM2.5 Analysis (Google Earth Engine)

A Google Earth Engine (GEE) Code Editor script for analysing satellite-derived
PM2.5 over Nepal from 2000 to 2022. It covers trends, seasonality, health
benchmarks, population exposure, elevation zones, district rankings, and
hotspots, with an interactive map.

## Features

| Section | What it does |
|---|---|
| Annual statistics | Mean, median, min, max, std dev, P10/P90 per year, with trendline chart |
| Pixel trends | Sen's slope and Mann-Kendall significance maps |
| Period comparison | Baseline vs recent maps: absolute and percent change |
| Variability | Coefficient of variation, year of maximum, years above a threshold |
| Seasonality | Monthly climatology, four Nepal seasons, winter/monsoon ratio, anomalies |
| WHO 2021 classes | Annual guideline and interim-target classification, area per class |
| Population exposure | WorldPop-based exposure and population-weighted PM2.5 |
| Elevation zones | Terai, Siwalik/valleys, hills, mountains |
| Districts and hotspots | Top-15 ranking, hotspot pixels (high and significantly rising) |
| Cities | Time series and monthly cycles for 9 major cities |
| Interactive UI | Year slider, legend, click-to-chart for any point |
| Exports | CSV tables and a multi-band GeoTIFF of derived layers |

## Repository structure

```
nepal-pm25-gee/
├── README.md
├── LICENSE
├── CITATION.cff
├── .gitignore
└── scripts/
    └── nepal_pm25_analysis.js
```

## Requirements

- A free [Google Earth Engine](https://earthengine.google.com/) account
- Access to the [Code Editor](https://code.earthengine.google.com/)
- A Nepal boundary asset (see below)

## Quick start

1. Open the [GEE Code Editor](https://code.earthengine.google.com/).
2. Create a new script and paste the contents of `scripts/nepal_pm25_analysis.js`.
3. Replace the boundary asset path with your own (see below).
4. Click **Run**.
5. To export, open the **Tasks** tab and click **Run** on each export task.

### Nepal boundary asset

The script references a private asset:

```javascript
var nepal = ee.FeatureCollection('projects/mygeepr/assets/Nepal');
```

Other users cannot read this asset. Either upload your own Nepal boundary
(Code Editor > Assets > New > Shapefile) and change the path, or use a public
boundary such as:

```javascript
var nepal = ee.FeatureCollection('FAO/GAUL_SIMPLIFIED_500m/2015/level0')
  .filter(ee.Filter.eq('ADM0_NAME', 'Nepal'));
```

## Configuration

All tunable parameters are in the `CONFIG` block at the top of the script:

```javascript
var CONFIG = {
  startYear: 2000,
  endYear: 2022,
  baseline: [2000, 2004],
  recent: [2018, 2022],
  focusYear: 2020,
  scale: 1000,
  tileScale: 4,
  pValue: 0.05,
  exceedThreshold: 35,
  hotspotThreshold: 35,
  runPopulationWeighted: true,
  runDistrictStats: true
};
```

- If you hit "memory limit exceeded" errors, raise `tileScale` to 8 or 16.
- If the script is slow, set `runPopulationWeighted` or `runDistrictStats` to `false`.
- `exceedThreshold` defaults to 35 ug/m3 (WHO 2021 Interim Target 1). Set it to
  the Nepal national standard you want to use and verify the current value.

## Outputs

Exports go to a `GEE_Exports` folder in Google Drive:

- `Nepal_PM25_Annual_Statistics.csv`
- `Nepal_PM25_Seasonal_Annual.csv`
- `Nepal_PM25_Monthly_Climatology.csv`
- `Nepal_PM25_PopulationExposure_Annual.csv`
- `Nepal_PM25_District_Statistics.csv`
- `Nepal_PM25_DerivedLayers.tif` (multi-band)
- `Nepal_PM25_<focusYear>.tif`

## Data sources

- PM2.5: `projects/sat-io/open-datasets/GLOBAL-SATELLITE-PM25` (monthly and annual,
  about 0.01 degrees) from the
  [GEE Community Catalog](https://gee-community-catalog.org/). Check the dataset
  page for the exact version and citation of the underlying product
  (Atmospheric Composition Analysis Group, Washington University in St. Louis).
- Population: `WorldPop/GP/100m/pop` (2000-2020; later years reuse 2020)
- Elevation: `USGS/SRTMGL1_003`
- Districts: `FAO/GAUL_SIMPLIFIED_500m/2015/level2`

## Limitations

- About 1 km satellite-derived estimates smooth out local peaks (for example
  Kathmandu Valley and Terai cities). Validate against ground monitors such as
  OpenAQ or Department of Environment stations before drawing local conclusions.
- FAO GAUL (2015) districts do not match Nepal's current provinces and districts.
  Supply your own boundary asset if you need current administrative units.
- Population exposure uses 2020 population for years after 2020.
- Winter (DJF) uses January-February and December of the same calendar year.

## Ideas for extension

- Sentinel-5P aerosol index, MODIS MAIAC AOD
- ERA5 meteorology (boundary-layer height, wind, rainfall)
- MODIS/VIIRS fire counts for crop-burning analysis
- Land-cover breakdowns (ESA WorldCover, Dynamic World)
- Province-level health-burden estimates

## Citation

If you use this code in your work, please cite:

> Bhattarai, C. (2026). *Nepal PM2.5 Analysis using Google Earth Engine* (Version 1.0.0) [Computer software]. https://github.com/YOUR_USERNAME/nepal-pm25-gee

**BibTeX**

```bibtex
@software{bhattarai2026nepalpm25,
  author  = {Bhattarai, Charan},
  title   = {Nepal PM2.5 Analysis using Google Earth Engine},
  year    = {2026},
  version = {1.0.0},
  url     = {https://github.com/YOUR_USERNAME/nepal-pm25-gee}
}
```

**APA:** Bhattarai, C. (2026). *Nepal PM2.5 Analysis using Google Earth Engine* (Version 1.0.0) [Computer software]. GitHub. https://github.com/YOUR_USERNAME/nepal-pm25-gee

## License

MIT. See [LICENSE](LICENSE).

## Acknowledgements

Built with Google Earth Engine. Please also cite the original PM2.5, WorldPop,
SRTM, and FAO GAUL datasets in any publication.
EOF
