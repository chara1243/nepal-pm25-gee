cat > scripts/nepal_pm25_analysis.js << 'EOF'
// Author: Charan Bhattarai (2026)
// License: MIT
// =====================================================================
// PM2.5 ANALYSIS FOR NEPAL  (GLOBAL-SATELLITE-PM25, 2000-2022)
// Google Earth Engine - Code Editor script
//
// SECTIONS
//  0. Configuration (all tunable parameters in one place)
//  1. Data loading + cleaning (robust band naming, year/month properties)
//  2. Nepal-wide annual statistics (mean, median, p10, p90, min, max, std)
//  3. Pixel-level trends (Sen's slope + Mann-Kendall significance)
//  4. Period comparison (baseline vs recent, % change, anomaly)
//  5. Variability & extremes (CV, year of maximum, years above threshold)
//  6. Seasonality (monthly climatology, Nepal seasons, anomalies)
//  7. Health benchmarks (WHO 2021 classes, area per class)
//  8. Population exposure (WorldPop, population-weighted PM2.5)
//  9. Elevation / physiographic zones (Terai, hills, mountains)
// 10. District ranking + hotspot detection
// 11. City time series + monthly cycles
// 12. Interactive UI (year slider, legend, click-to-chart)
// 13. Exports
// =====================================================================


// ---------------------------------------------------------------------
// 0. CONFIGURATION
// ---------------------------------------------------------------------
var CONFIG = {
  startYear: 2000,
  endYear: 2022,
  baseline: [2000, 2004],        // reference period
  recent: [2018, 2022],          // comparison period
  focusYear: 2020,               // year for single-year maps / exposure
  scale: 1000,                   // analysis scale in metres (~0.01 deg)
  tileScale: 4,                  // raise to 8/16 if you hit memory errors
  pValue: 0.05,                  // significance level for trends
  exceedThreshold: 35,           // ug/m3 used for "years above threshold"
                                 // (35 = WHO 2021 Interim Target 1; set to the
                                 //  Nepal national standard you want to use)
  hotspotThreshold: 35,          // ug/m3 for hotspot definition
  runPopulationWeighted: true,   // set false if the script feels slow
  runDistrictStats: true
};

var WHO_BREAKS = [5, 10, 15, 25, 35];   // WHO 2021 AQG + interim targets (annual)
var WHO_LABELS = [
  'Meets AQG (<5)', '5-10', '10-15 (IT-4)', '15-25 (IT-3)',
  '25-35 (IT-2)', '>=35 (above IT-1)'
];
var WHO_PALETTE = ['#2c7bb6', '#abd9e9', '#ffffbf', '#fdae61', '#d7191c', '#7f0000'];

// Study area
// NOTE: this is a private asset. Replace with your own, or use the public
// alternative below (uncomment it and comment out the line after it):
// var nepal = ee.FeatureCollection('FAO/GAUL_SIMPLIFIED_500m/2015/level0')
//   .filter(ee.Filter.eq('ADM0_NAME', 'Nepal'));
var nepal = ee.FeatureCollection('projects/mygeepr/assets/Nepal');
var geom = nepal.geometry();

// Districts (FAO GAUL level 2). Replace with your own province/district asset
// if you need the current 7 provinces / 77 districts.
var districts = ee.FeatureCollection('FAO/GAUL_SIMPLIFIED_500m/2015/level2')
  .filter(ee.Filter.eq('ADM0_NAME', 'Nepal'));

// Major cities (5 km buffer so you average a few pixels, not just one)
var cityPoints = {
  'Kathmandu': [85.324, 27.717],
  'Pokhara': [83.985, 28.209],
  'Birgunj': [84.877, 27.013],
  'Biratnagar': [87.282, 26.455],
  'Bharatpur': [84.430, 27.680],
  'Butwal': [83.450, 27.700],
  'Janakpur': [85.925, 26.727],
  'Nepalgunj': [81.617, 28.050],
  'Dhangadhi': [80.590, 28.690]
};
var cities = ee.FeatureCollection(Object.keys(cityPoints).map(function(name) {
  var c = cityPoints[name];
  return ee.Feature(ee.Geometry.Point(c).buffer(5000), {name: name});
}));


// ---------------------------------------------------------------------
// 1. DATA LOADING + CLEANING
// ---------------------------------------------------------------------
var RAW_MONTHLY = ee.ImageCollection('projects/sat-io/open-datasets/GLOBAL-SATELLITE-PM25/MONTHLY');
var RAW_ANNUAL = ee.ImageCollection('projects/sat-io/open-datasets/GLOBAL-SATELLITE-PM25/ANNUAL');

// Rename first band to PM25 (no need to guess 'b1'), clip, add year/month.
function prepare(img) {
  var d = img.date();
  return img.select([0], ['PM25'])
    .clip(geom)
    .set({year: d.get('year'), month: d.get('month')})
    .copyProperties(img, ['system:time_start']);
}

var annual = RAW_ANNUAL
  .filterBounds(geom)
  .filter(ee.Filter.calendarRange(CONFIG.startYear, CONFIG.endYear, 'year'))
  .map(prepare)
  .sort('system:time_start');

var monthly = RAW_MONTHLY
  .filterBounds(geom)
  .filter(ee.Filter.calendarRange(CONFIG.startYear, CONFIG.endYear, 'year'))
  .map(prepare)
  .sort('system:time_start');

print('Annual images:', annual.size(), '| Monthly images:', monthly.size());
print('Original band names:', RAW_ANNUAL.first().bandNames());

var proj = annual.first().projection();     // native PM2.5 grid, reused below

function yearImg(y) {
  return ee.Image(annual.filter(ee.Filter.eq('year', y)).first());
}
function periodMean(a, b) {
  return annual.filter(ee.Filter.rangeContains('year', a, b)).mean();
}
// Reduce an image over Nepal -> dictionary
function regionMean(img) {
  return img.reduceRegion({
    reducer: ee.Reducer.mean(), geometry: geom, scale: CONFIG.scale,
    maxPixels: 1e10, tileScale: CONFIG.tileScale
  });
}

// Visualisation
var pmVis = {min: 0, max: 60,
  palette: ['#2c7bb6', '#00a6ca', '#00ccbc', '#90eb9d', '#ffff8c',
            '#f9d057', '#f29e2e', '#e76818', '#d7191c', '#7f0000']};
var trendVis = {min: -1.5, max: 1.5,
  palette: ['#08519c', '#6baed6', '#f7f7f7', '#fb6a4a', '#a50f15']};
var pctVis = {min: -50, max: 150,
  palette: ['#2166ac', '#f7f7f7', '#fdae61', '#d7191c', '#7f0000']};
var whoVis = {min: 0, max: 5, palette: WHO_PALETTE};

Map.centerObject(nepal, 7);
Map.setOptions('HYBRID');
Map.addLayer(nepal.style({color: 'black', fillColor: '00000000', width: 1.5}), {}, 'Nepal boundary');


// ---------------------------------------------------------------------
// 2. NEPAL-WIDE ANNUAL STATISTICS
// ---------------------------------------------------------------------
var statsReducer = ee.Reducer.mean()
  .combine({reducer2: ee.Reducer.median(), sharedInputs: true})
  .combine({reducer2: ee.Reducer.min(), sharedInputs: true})
  .combine({reducer2: ee.Reducer.max(), sharedInputs: true})
  .combine({reducer2: ee.Reducer.stdDev(), sharedInputs: true})
  .combine({reducer2: ee.Reducer.percentile([10, 90]), sharedInputs: true});

// Key naming differs between 1-band/multi-band outputs; this handles both.
function pick(d, key) {
  return ee.Algorithms.If(d.contains(key), d.get(key), d.get('PM25_' + key));
}

var nepalStats = annual.map(function(img) {
  var d = img.reduceRegion({
    reducer: statsReducer, geometry: geom, scale: CONFIG.scale,
    maxPixels: 1e10, tileScale: CONFIG.tileScale
  });
  return ee.Feature(null, {
    year: img.get('year'),
    mean: pick(d, 'mean'), median: pick(d, 'median'),
    min: pick(d, 'min'), max: pick(d, 'max'), stdDev: pick(d, 'stdDev'),
    p10: pick(d, 'p10'), p90: pick(d, 'p90'),
    'system:time_start': img.get('system:time_start')
  });
});
print('Nepal annual statistics:', nepalStats.limit(5));

print(ui.Chart.feature.byFeature(nepalStats, 'year', ['mean', 'p10', 'p90'])
  .setChartType('LineChart')
  .setOptions({
    title: 'Annual PM2.5 in Nepal: spatial mean and 10th-90th percentile',
    hAxis: {title: 'Year', format: '####'}, vAxis: {title: 'PM2.5 (ug/m3)'},
    series: {0: {lineWidth: 3, color: '#d7191c'},
             1: {lineDashStyle: [4, 4], color: '#2c7bb6'},
             2: {lineDashStyle: [4, 4], color: '#7f0000'}},
    trendlines: {0: {type: 'linear', showR2: true, visibleInLegend: true}}
  }));


// ---------------------------------------------------------------------
// 3. PIXEL-LEVEL TRENDS (Sen's slope + Mann-Kendall)
// ---------------------------------------------------------------------
var withYear = annual.map(function(img) {
  var y = ee.Image.constant(ee.Number(img.get('year'))).toFloat().rename('year');
  return img.addBands(y);
});
var xy = withYear.select(['year', 'PM25']);

var sens = xy.reduce(ee.Reducer.sensSlope());          // bands: slope, offset
var kendall = xy.reduce(ee.Reducer.kendallsCorrelation()); // bands: tau, p-value
var slope = sens.select('slope').rename('trend');      // ug/m3 per year
var pVal = kendall.select('p-value').rename('p');
var sigMask = pVal.lt(CONFIG.pValue);

Map.addLayer(slope, trendVis, "Trend: Sen's slope (ug/m3/yr)", false);
Map.addLayer(slope.updateMask(sigMask), trendVis,
  'Trend: significant only (p<' + CONFIG.pValue + ')', false);

// Share of Nepal with significant increase / decrease
var incArea = ee.Image.pixelArea().divide(1e6)
  .updateMask(sigMask.and(slope.gt(0))).reduceRegion({
    reducer: ee.Reducer.sum(), geometry: geom, scale: CONFIG.scale,
    maxPixels: 1e10, tileScale: CONFIG.tileScale});
var decArea = ee.Image.pixelArea().divide(1e6)
  .updateMask(sigMask.and(slope.lt(0))).reduceRegion({
    reducer: ee.Reducer.sum(), geometry: geom, scale: CONFIG.scale,
    maxPixels: 1e10, tileScale: CONFIG.tileScale});
print('Area with significant INCREASE (km2):', incArea.get('area'));
print('Area with significant DECREASE (km2):', decArea.get('area'));
print('Nepal-mean Sen slope (ug/m3/yr):', regionMean(slope).get('trend'));


// ---------------------------------------------------------------------
// 4. PERIOD COMPARISON
// ---------------------------------------------------------------------
var baseMean = periodMean(CONFIG.baseline[0], CONFIG.baseline[1]).rename('PM25_base');
var recentMean = periodMean(CONFIG.recent[0], CONFIG.recent[1]).rename('PM25_recent');
var absChange = recentMean.subtract(baseMean).rename('abs_change');
var pctChange = absChange.divide(baseMean).multiply(100).rename('pct_change');
var longTermMean = annual.mean().rename('PM25_longterm');

Map.addLayer(yearImg(CONFIG.focusYear), pmVis, 'PM2.5 annual ' + CONFIG.focusYear);
Map.addLayer(longTermMean, pmVis, 'Long-term mean ' + CONFIG.startYear + '-' + CONFIG.endYear, false);
Map.addLayer(baseMean, pmVis, 'Mean ' + CONFIG.baseline.join('-'), false);
Map.addLayer(recentMean, pmVis, 'Mean ' + CONFIG.recent.join('-'), false);
Map.addLayer(absChange, {min: -10, max: 20,
  palette: ['#2166ac', '#f7f7f7', '#fdae61', '#d7191c']}, 'Absolute change (ug/m3)', false);
Map.addLayer(pctChange, pctVis, 'Percent change (%)', false);

print('Nepal mean, baseline:', regionMean(baseMean).get('PM25_base'));
print('Nepal mean, recent:', regionMean(recentMean).get('PM25_recent'));
print('Nepal mean % change:', regionMean(pctChange).get('pct_change'));


// ---------------------------------------------------------------------
// 5. VARIABILITY & EXTREMES
// ---------------------------------------------------------------------
var multiYearStats = annual.reduce(
  ee.Reducer.mean()
    .combine({reducer2: ee.Reducer.min(), sharedInputs: true})
    .combine({reducer2: ee.Reducer.max(), sharedInputs: true})
    .combine({reducer2: ee.Reducer.stdDev(), sharedInputs: true})
    .combine({reducer2: ee.Reducer.percentile([90]), sharedInputs: true}));
// bands: PM25_mean, PM25_min, PM25_max, PM25_stdDev, PM25_p90

var cv = multiYearStats.select('PM25_stdDev')
  .divide(multiYearStats.select('PM25_mean')).multiply(100).rename('cv_pct');

// Year in which each pixel reached its maximum
var yearOfMax = withYear.qualityMosaic('PM25').select('year').rename('year_of_max');

// Number of years above threshold
var yearsAbove = annual.map(function(img) {
  return img.gte(CONFIG.exceedThreshold).rename('n');
}).sum().rename('years_above');

Map.addLayer(multiYearStats.select('PM25_max'), pmVis, 'Maximum annual PM2.5', false);
Map.addLayer(multiYearStats.select('PM25_p90'), pmVis, '90th percentile (across years)', false);
Map.addLayer(cv, {min: 0, max: 40, palette: ['white', 'yellow', 'orange', 'red']},
  'Coefficient of variation (%)', false);
Map.addLayer(yearOfMax, {min: CONFIG.startYear, max: CONFIG.endYear,
  palette: ['#440154', '#3b528b', '#21918c', '#5ec962', '#fde725']}, 'Year of maximum', false);
Map.addLayer(yearsAbove, {min: 0, max: CONFIG.endYear - CONFIG.startYear + 1,
  palette: ['white', 'orange', 'red', 'darkred']},
  'Years above ' + CONFIG.exceedThreshold + ' ug/m3', false);


// ---------------------------------------------------------------------
// 6. SEASONALITY
// ---------------------------------------------------------------------
// 6a. Monthly climatology (12 images, averaged over all years)
var monthlyClim = ee.ImageCollection.fromImages(
  ee.List.sequence(1, 12).map(function(m) {
    m = ee.Number(m);
    return monthly.filter(ee.Filter.calendarRange(m, m, 'month')).mean()
      .set({month: m, 'system:index': m.format('%02d')});
  }));

var climFC = monthlyClim.map(function(img) {
  return ee.Feature(null, {month: img.get('month'),
    pm25: regionMean(img).get('PM25')});
});
print(ui.Chart.feature.byFeature(climFC, 'month', 'pm25').setChartType('ColumnChart')
  .setOptions({title: 'Nepal monthly climatology of PM2.5',
    hAxis: {title: 'Month'}, vAxis: {title: 'PM2.5 (ug/m3)'},
    legend: {position: 'none'}, colors: ['#e76818']}));

// 6b. Nepal seasons
var seasons = {
  winter: {label: 'Winter (DJF)',
    filter: ee.Filter.or(ee.Filter.calendarRange(12, 12, 'month'),
                         ee.Filter.calendarRange(1, 2, 'month'))},
  premonsoon: {label: 'Pre-monsoon (MAM)', filter: ee.Filter.calendarRange(3, 5, 'month')},
  monsoon: {label: 'Monsoon (JJAS)', filter: ee.Filter.calendarRange(6, 9, 'month')},
  postmonsoon: {label: 'Post-monsoon (ON)', filter: ee.Filter.calendarRange(10, 11, 'month')}
};
var seasonMean = {};
Object.keys(seasons).forEach(function(k) {
  seasonMean[k] = monthly.filter(seasons[k].filter).mean().rename('PM25');
  Map.addLayer(seasonMean[k], pmVis, 'Season mean: ' + seasons[k].label, false);
});

// Winter-to-monsoon ratio (how strongly heating/burning/inversions dominate)
var seasonalityRatio = seasonMean.winter.divide(seasonMean.monsoon).rename('winter_monsoon_ratio');
Map.addLayer(seasonalityRatio, {min: 1, max: 4,
  palette: ['white', 'yellow', 'orange', 'red', 'purple']}, 'Winter / monsoon ratio', false);

// Seasonal time series (one value per year per season)
var years = ee.List.sequence(CONFIG.startYear, CONFIG.endYear);
var seasonalSeries = ee.FeatureCollection(years.map(function(y) {
  var yM = monthly.filter(ee.Filter.calendarRange(y, y, 'year'));
  var props = {year: y};
  Object.keys(seasons).forEach(function(k) {
    props[k] = yM.filter(seasons[k].filter).mean().reduceRegion({
      reducer: ee.Reducer.mean(), geometry: geom, scale: CONFIG.scale * 2,
      maxPixels: 1e10, tileScale: CONFIG.tileScale}).get('PM25');
  });
  return ee.Feature(null, props);
}));
print(ui.Chart.feature.byFeature(seasonalSeries, 'year',
    ['winter', 'premonsoon', 'monsoon', 'postmonsoon'])
  .setChartType('LineChart')
  .setOptions({title: 'Seasonal PM2.5 in Nepal (DJF uses Jan-Feb + Dec of same year)',
    hAxis: {format: '####'}, vAxis: {title: 'PM2.5 (ug/m3)'},
    series: {0: {color: '#2c7bb6'}, 1: {color: '#f29e2e'},
             2: {color: '#31a354'}, 3: {color: '#7f0000'}},
    trendlines: {0: {}, 1: {}, 2: {}, 3: {}}}));

// 6c. Deseasonalised monthly anomalies
var anomalies = monthly.map(function(img) {
  var clim = ee.Image(monthlyClim.filter(ee.Filter.eq('month', img.get('month'))).first());
  return img.subtract(clim).rename('anomaly')
    .copyProperties(img, ['system:time_start', 'year', 'month']);
});
print(ui.Chart.image.series(anomalies, geom, ee.Reducer.mean(), CONFIG.scale * 5)
  .setOptions({title: 'Monthly PM2.5 anomaly vs climatology (Nepal mean)',
    vAxis: {title: 'ug/m3'}, lineWidth: 1, colors: ['#d7191c']}));


// ---------------------------------------------------------------------
// 7. HEALTH BENCHMARKS (WHO 2021)
// ---------------------------------------------------------------------
function whoClass(img) {
  var c = ee.Image(0);
  WHO_BREAKS.forEach(function(b) { c = c.where(img.gte(b), c.add(1)); });
  return c.updateMask(img.mask()).rename('who_class');
}
var whoFocus = whoClass(yearImg(CONFIG.focusYear));
Map.addLayer(whoFocus, whoVis, 'WHO class ' + CONFIG.focusYear, false);
Map.addLayer(whoClass(recentMean), whoVis, 'WHO class, mean ' + CONFIG.recent.join('-'), false);


// ---------------------------------------------------------------------
// 8. POPULATION EXPOSURE (WorldPop 100 m, aggregated to the PM2.5 grid)
// ---------------------------------------------------------------------
var worldPop = ee.ImageCollection('WorldPop/GP/100m/pop')
  .filter(ee.Filter.eq('country', 'NPL'));

// WorldPop ends in 2020; later years reuse 2020 population.
function popOnPmGrid(year) {
  var y = ee.Number(year).min(2020);
  return worldPop.filter(ee.Filter.eq('year', y)).mosaic()
    .select('population')
    .reduceResolution({reducer: ee.Reducer.sum(), maxPixels: 1024})
    .reproject({crs: proj});
}

var popFocus = popOnPmGrid(CONFIG.focusYear);

// Population and area in each WHO class (focus year)
var areaImg = ee.Image.pixelArea().divide(1e6).rename('area');
var exposureFC = ee.FeatureCollection(ee.List.sequence(0, 5).map(function(c) {
  c = ee.Number(c);
  var m = whoFocus.eq(c);
  var area = areaImg.updateMask(m).reduceRegion({reducer: ee.Reducer.sum(),
    geometry: geom, scale: CONFIG.scale, maxPixels: 1e10, tileScale: CONFIG.tileScale});
  var pop = popFocus.updateMask(m).reduceRegion({reducer: ee.Reducer.sum(),
    geometry: geom, scale: CONFIG.scale, maxPixels: 1e10, tileScale: CONFIG.tileScale});
  return ee.Feature(null, {
    who_class: ee.List(WHO_LABELS).get(c.int()),
    area_km2: area.get('area'), population: pop.get('population')});
}));
print('Exposure by WHO class, ' + CONFIG.focusYear + ':', exposureFC);
print(ui.Chart.feature.byFeature(exposureFC, 'who_class', 'population')
  .setChartType('ColumnChart')
  .setOptions({title: 'Population by PM2.5 class, ' + CONFIG.focusYear,
    vAxis: {title: 'People'}, hAxis: {title: 'PM2.5 class (ug/m3)'},
    legend: {position: 'none'}, colors: ['#d7191c']}));

// Population-weighted PM2.5 + people above threshold, every year
if (CONFIG.runPopulationWeighted) {
  var popSeries = annual.map(function(img) {
    var p = popOnPmGrid(img.get('year'));
    var red = function(image, key) {
      return ee.Number(image.reduceRegion({reducer: ee.Reducer.sum(), geometry: geom,
        scale: CONFIG.scale, maxPixels: 1e10, tileScale: CONFIG.tileScale}).get(key));
    };
    var totalPop = red(p, 'population');
    var weighted = red(img.multiply(p), 'PM25').divide(totalPop);
    var above = red(p.updateMask(img.gte(CONFIG.exceedThreshold)), 'population');
    return ee.Feature(null, {
      year: img.get('year'),
      pop_weighted_pm25: weighted,
      area_mean_pm25: regionMean(img).get('PM25'),
      population: totalPop,
      pop_above_threshold: above,
      pct_pop_above_threshold: above.divide(totalPop).multiply(100)});
  });
  print(ui.Chart.feature.byFeature(popSeries, 'year',
      ['pop_weighted_pm25', 'area_mean_pm25']).setChartType('LineChart')
    .setOptions({title: 'Population-weighted vs area-mean PM2.5',
      hAxis: {format: '####'}, vAxis: {title: 'ug/m3'},
      series: {0: {color: '#d7191c', lineWidth: 3}, 1: {color: '#2c7bb6'}}}));
  print(ui.Chart.feature.byFeature(popSeries, 'year', 'pct_pop_above_threshold')
    .setChartType('ColumnChart')
    .setOptions({title: '% of population living above ' + CONFIG.exceedThreshold + ' ug/m3',
      hAxis: {format: '####'}, vAxis: {title: '%'}, legend: {position: 'none'},
      colors: ['#7f0000']}));
  Export.table.toDrive({collection: popSeries,
    description: 'Nepal_PM25_PopulationExposure_Annual',
    folder: 'GEE_Exports', fileFormat: 'CSV'});
}


// ---------------------------------------------------------------------
// 9. ELEVATION / PHYSIOGRAPHIC ZONES
// ---------------------------------------------------------------------
var demRaw = ee.Image('USGS/SRTMGL1_003').select('elevation');
var dem = demRaw.reduceResolution({reducer: ee.Reducer.mean(), maxPixels: 4096})
  .reproject({crs: proj}).clip(geom).rename('elev');

// Editable breaks (m): Terai/plains, Siwalik+valleys, hills, high mountains
var zoneNames = ['Terai/plains (<500 m)', 'Siwalik/valleys (500-1500 m)',
                 'Hills (1500-3000 m)', 'Mountains (>3000 m)'];
var zone = ee.Image(0).where(dem.gte(500), 1).where(dem.gte(1500), 2)
  .where(dem.gte(3000), 3).updateMask(dem.mask()).rename('zone');

var zoneFC = ee.FeatureCollection(ee.List.sequence(0, 3).map(function(z) {
  z = ee.Number(z);
  var m = zone.eq(z);
  function stat(img, band) {
    return img.updateMask(m).reduceRegion({reducer: ee.Reducer.mean(), geometry: geom,
      scale: CONFIG.scale, maxPixels: 1e10, tileScale: CONFIG.tileScale}).get(band);
  }
  return ee.Feature(null, {
    zone: ee.List(zoneNames).get(z.int()),
    longterm: stat(longTermMean, 'PM25_longterm'),
    winter: stat(seasonMean.winter, 'PM25'),
    monsoon: stat(seasonMean.monsoon, 'PM25'),
    trend: stat(slope, 'trend')});
}));
print('PM2.5 by elevation zone:', zoneFC);
print(ui.Chart.feature.byFeature(zoneFC, 'zone', ['longterm', 'winter', 'monsoon'])
  .setChartType('ColumnChart')
  .setOptions({title: 'PM2.5 by physiographic zone',
    vAxis: {title: 'ug/m3'}, colors: ['#555555', '#2c7bb6', '#31a354']}));

Map.addLayer(dem, {min: 0, max: 6000, palette: ['#006837', '#ffffbf', '#8c510a', 'white']},
  'Elevation (aggregated)', false);


// ---------------------------------------------------------------------
// 10. DISTRICT RANKING + HOTSPOTS
// ---------------------------------------------------------------------
// Hotspot = recent mean above threshold AND significant increasing trend
var hotspots = recentMean.gte(CONFIG.hotspotThreshold)
  .and(slope.gt(0)).and(sigMask).selfMask().rename('hotspot');
Map.addLayer(hotspots, {palette: ['magenta']}, 'Hotspots (high + rising)', false);
print('Hotspot area (km2):', areaImg.updateMask(hotspots).reduceRegion({
  reducer: ee.Reducer.sum(), geometry: geom, scale: CONFIG.scale,
  maxPixels: 1e10, tileScale: CONFIG.tileScale}).get('area'));

if (CONFIG.runDistrictStats) {
  var districtStack = ee.Image.cat([
    recentMean, baseMean, pctChange,
    slope.rename('trend_ugm3_yr'), yearsAbove,
    cv, seasonMean.winter.rename('winter_mean'), seasonMean.monsoon.rename('monsoon_mean')
  ]).toFloat();

  var districtStats = districtStack.reduceRegions({
    collection: districts, reducer: ee.Reducer.mean(),
    scale: CONFIG.scale, tileScale: CONFIG.tileScale});

  // add population + population-weighted exposure
  var popBand = popFocus.rename('population');
  var weightedBand = yearImg(CONFIG.focusYear).multiply(popFocus).rename('pm_x_pop');
  var popStack = ee.Image.cat([popBand, weightedBand]);
  districtStats = popStack.reduceRegions({
    collection: districtStats, reducer: ee.Reducer.sum(),
    scale: CONFIG.scale, tileScale: CONFIG.tileScale
  }).map(function(f) {
    var pw = ee.Number(f.get('pm_x_pop')).divide(ee.Number(f.get('population')));
    return f.set('pop_weighted_pm25', pw);
  });

  var top15 = districtStats.sort('PM25_recent', false).limit(15);
  print('Top 15 districts by PM2.5 (' + CONFIG.recent.join('-') + '):',
    top15.select(['ADM2_NAME', 'PM25_recent', 'trend_ugm3_yr', 'pct_change', 'population']));
  print(ui.Chart.feature.byFeature(top15, 'ADM2_NAME', 'PM25_recent')
    .setChartType('BarChart')
    .setOptions({title: 'Most polluted districts, mean ' + CONFIG.recent.join('-'),
      hAxis: {title: 'ug/m3'}, legend: {position: 'none'}, colors: ['#d7191c']}));

  // Choropleth of districts
  var distVis = districtStats.map(function(f) { return f.set('v', f.get('PM25_recent')); })
    .reduceToImage(['v'], ee.Reducer.first()).rename('PM25_district');
  Map.addLayer(distVis, pmVis, 'District mean PM2.5 (recent)', false);

  Export.table.toDrive({collection: districtStats.select(
      ['ADM1_NAME', 'ADM2_NAME', 'PM25_recent', 'PM25_base', 'pct_change',
       'trend_ugm3_yr', 'years_above', 'cv_pct', 'winter_mean', 'monsoon_mean',
       'population', 'pop_weighted_pm25'], null, false),
    description: 'Nepal_PM25_District_Statistics',
    folder: 'GEE_Exports', fileFormat: 'CSV'});
}


// ---------------------------------------------------------------------
// 11. CITY TIME SERIES + MONTHLY CYCLES
// ---------------------------------------------------------------------
print(ui.Chart.image.seriesByRegion({
  imageCollection: annual, regions: cities, reducer: ee.Reducer.mean(),
  band: 'PM25', scale: CONFIG.scale, xProperty: 'system:time_start', seriesProperty: 'name'
}).setChartType('LineChart').setOptions({
  title: 'Annual PM2.5 in major cities (5 km buffers)',
  vAxis: {title: 'ug/m3'}, lineWidth: 2, pointSize: 2}));

print(ui.Chart.image.seriesByRegion({
  imageCollection: monthlyClim, regions: cities, reducer: ee.Reducer.mean(),
  band: 'PM25', scale: CONFIG.scale, xProperty: 'month', seriesProperty: 'name'
}).setChartType('LineChart').setOptions({
  title: 'Monthly climatology by city',
  hAxis: {title: 'Month', ticks: [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12]},
  vAxis: {title: 'ug/m3'}, lineWidth: 2}));


// ---------------------------------------------------------------------
// 12. INTERACTIVE UI
// ---------------------------------------------------------------------
function makeLegend(title, vis, position) {
  var panel = ui.Panel({style: {position: position, padding: '8px 12px'}});
  panel.add(ui.Label(title, {fontWeight: 'bold', margin: '0 0 4px 0'}));
  var lon = ee.Image.pixelLonLat().select('longitude');
  var grad = lon.multiply((vis.max - vis.min) / 100.0).add(vis.min).visualize(vis);
  panel.add(ui.Thumbnail({image: grad,
    params: {bbox: '0,0,100,10', dimensions: '200x15'}, style: {margin: '2px 0'}}));
  panel.add(ui.Panel([
    ui.Label(String(vis.min), {margin: '0 60px 0 0'}),
    ui.Label(String((vis.min + vis.max) / 2), {margin: '0 60px 0 0'}),
    ui.Label(String(vis.max))], ui.Panel.Layout.flow('horizontal')));
  return panel;
}
Map.add(makeLegend('PM2.5 (ug/m3)', pmVis, 'bottom-left'));

// Year slider
var selectedLayer = null;
function showYear(y) {
  if (selectedLayer) { Map.layers().remove(selectedLayer); }
  selectedLayer = ui.Map.Layer(yearImg(y), pmVis, 'PM2.5 (slider) ' + y);
  Map.layers().add(selectedLayer);
}
var controlPanel = ui.Panel({style: {position: 'top-right', padding: '8px'}});
controlPanel.add(ui.Label('Nepal PM2.5 explorer', {fontWeight: 'bold'}));
controlPanel.add(ui.Label('Select year:'));
controlPanel.add(ui.Slider({min: CONFIG.startYear, max: CONFIG.endYear,
  value: CONFIG.focusYear, step: 1, style: {width: '220px'}, onChange: showYear}));
controlPanel.add(ui.Label('Click the map for a point time series.',
  {fontSize: '11px', color: 'gray'}));
Map.add(controlPanel);
showYear(CONFIG.focusYear);

// Click-to-chart (annual series + monthly series at the clicked point)
var chartPanel = ui.Panel({style: {position: 'bottom-right', width: '420px'}});
Map.add(chartPanel);
Map.style().set('cursor', 'crosshair');
Map.onClick(function(coords) {
  var pt = ee.Geometry.Point([coords.lon, coords.lat]);
  chartPanel.clear();
  chartPanel.add(ui.Label('Lon ' + coords.lon.toFixed(3) + ', Lat ' + coords.lat.toFixed(3),
    {fontWeight: 'bold'}));
  chartPanel.add(ui.Chart.image.series(annual, pt, ee.Reducer.mean(), CONFIG.scale)
    .setOptions({title: 'Annual PM2.5', vAxis: {title: 'ug/m3'},
      colors: ['#d7191c'], legend: {position: 'none'},
      trendlines: {0: {type: 'linear'}}}));
  chartPanel.add(ui.Chart.image.series(monthly, pt, ee.Reducer.mean(), CONFIG.scale)
    .setOptions({title: 'Monthly PM2.5', vAxis: {title: 'ug/m3'},
      colors: ['#2c7bb6'], legend: {position: 'none'}, lineWidth: 1}));
});


// ---------------------------------------------------------------------
// 13. EXPORTS
// ---------------------------------------------------------------------
Export.table.toDrive({
  collection: nepalStats, description: 'Nepal_PM25_Annual_Statistics',
  folder: 'GEE_Exports', fileFormat: 'CSV',
  selectors: ['year', 'mean', 'median', 'min', 'max', 'stdDev', 'p10', 'p90']});

Export.table.toDrive({
  collection: seasonalSeries, description: 'Nepal_PM25_Seasonal_Annual',
  folder: 'GEE_Exports', fileFormat: 'CSV'});

Export.table.toDrive({
  collection: climFC, description: 'Nepal_PM25_Monthly_Climatology',
  folder: 'GEE_Exports', fileFormat: 'CSV'});

// One multi-band GeoTIFF with the key derived layers
var exportStack = ee.Image.cat([
  longTermMean, baseMean, recentMean, absChange, pctChange,
  slope, pVal, cv, yearsAbove, yearOfMax,
  multiYearStats.select(['PM25_min', 'PM25_max', 'PM25_p90']),
  seasonMean.winter.rename('winter_mean'), seasonMean.monsoon.rename('monsoon_mean'),
  seasonMean.premonsoon.rename('premonsoon_mean'), seasonMean.postmonsoon.rename('postmonsoon_mean'),
  seasonalityRatio, whoFocus, dem
]).toFloat();
print('Export stack bands:', exportStack.bandNames());

Export.image.toDrive({
  image: exportStack, description: 'Nepal_PM25_DerivedLayers',
  folder: 'GEE_Exports', region: geom, scale: CONFIG.scale,
  crs: 'EPSG:4326', maxPixels: 1e10});

Export.image.toDrive({
  image: yearImg(CONFIG.focusYear), description: 'Nepal_PM25_' + CONFIG.focusYear,
  folder: 'GEE_Exports', region: geom, scale: CONFIG.scale,
  crs: 'EPSG:4326', maxPixels: 1e10});
EOF
