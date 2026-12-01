# Decoder model

How Vinomatrix turns a parcel, a grape and a vintage into a wine profile, and where every number comes from. Rules in `packages/domain/src/rules/` cite the section of this file they implement. Decision record: [ADR 0003](adr/0003-decoder-model.md).

Rule of the house: **no number without a source.** Values we computed ourselves are marked _derived_; values we lack are listed under [Gaps](#7-gaps), never guessed.

## 1. Model

After van Leeuwen and co-authors, terroir acts on the wine through a few measurable factors: **temperature** (it sets _when_ grapes ripen), **water status**, **nitrogen**, and the **cultivar** (each needs a different amount of heat). Soil acts mainly through water and nitrogen, not through "mineral taste" [vL2004, vL2018].

```
parcel (altitude, slope, aspect, soil)   station daily temperatures (vintage)   grape
            │                                        │                            │
            └──► local temperature (§3.1) ◄──────────┘                            │
                          │                                                       │
                          ▼                                                       ▼
                 heat sums from 1 March / 1 April  ──────────►  stage dates (§2): veraison, sugar ripeness
                          │
                          ▼
         ripening timing vs the ideal window (§4)  +  water / nitrogen proxies (§5)
                          │
                          ▼
         profile: acidity, body (potential alcohol), tannin (reds), aromatic freshness
         + the ids and French explanations of the rules that fired
```

The ripening date is the central quantity: the best wines come from grapes that ripen in a cool period at the end of the season [vLS2006, cited in vL2017 and vL2019].

**Out of the model (v1):** drinking window and sweetness. Both depend on winemaking and ageing, not on terroir, and no source in this body of work gives them (see ADR 0003).

## 2. Phenology: Grapevine Flowering Veraison (GFV)

[Parker2011, Parker2013]

```
S(t) = Σ_{d = 60}^{t} max(0, Tm(d))        Tm = daily mean temperature (°C), base 0 °C
stage reached on the first day t with S(t) ≥ F*(variety, stage)
```

Start day 60 (1 March, Northern Hemisphere; not shifted in leap years). A high-temperature cap did not improve the fit. Model efficiency for veraison 0.72 (RMSE 7.7 days) against 0.14 for classic GDD base 10 °C from 1 January [Parker2011].

**F\* (°C·day above 0 °C from day 60), [Parker2013] Tables 1–2.** _n_ = observations, EF = model efficiency.

| Variety                 | Flowering F\* | Veraison F\* | n (veraison) | EF (veraison) | Strength   |
| ----------------------- | ------------: | -----------: | -----------: | ------------: | ---------- |
| Garanoir                |          1179 |         2286 |            9 |          0.44 | indicative |
| Chasselas               |          1276 |         2374 |           72 |          0.87 | strong     |
| Gamaret                 |          1189 |         2406 |            9 |          0.32 | indicative |
| Pinot gris              |          1171 |         2472 |           15 |          0.89 | strong     |
| Gewürztraminer          |          1230 |         2510 |           28 |          0.87 | strong     |
| Pinot noir              |          1219 |         2511 |           80 |          0.75 | strong     |
| Sauvignon blanc         |          1282 |         2528 |           73 |          0.85 | strong     |
| Gamay                   |          1219 |         2533 |           75 |          0.68 | strong     |
| Chardonnay              |          1217 |         2547 |          105 |          0.82 | strong     |
| Merlot                  |          1269 |         2636 |          162 |          0.73 | strong     |
| Pinot noir "Cortaillod" |          1213 |         2466 |            9 |         −0.06 | indicative |
| Müller-Thurgau          |             — |            — |            — |             — | gap        |

Garanoir, Gamaret and the Pinot noir clones come from a single site with 9 observations each (Agroscope is a co-author; site not named). [Parker2011] Tables 6–7 give Chasselas 1274 / 2342; we use the 2013 values (larger dataset).

_Derived_ check, Neuchâtel station 1991–2020 means: veraison Garanoir 7 Aug, Chasselas 11 Aug, Gamaret 13 Aug, Pinot noir 18 Aug, Chardonnay 20 Aug.

### 2.1 Sugar ripeness: Grapevine Sugar Ripeness (GSR)

[Parker2020a, Parker2020b] Same form as GFV, start day 91 (1 April), base 0 °C, thresholds per variety for 170–220 g/L of sugar. Predicts the date a sugar level is reached, i.e. a harvest proxy. Validation RMSE 7–10 days.

**F\* (°C·day above 0 °C from day 91), [Parker2020a] Table 4.** Blank: zero or one observation, or an unrealistic F\* (table note).

| Variety        | 170 g/L | 180 g/L | 190 g/L | 200 g/L | 210 g/L | 220 g/L |
| -------------- | ------: | ------: | ------: | ------: | ------: | ------: |
| Sauvignon      |    2602 |    2671 |    2719 |    2820 |    2854 |    2895 |
| Gewürztraminer |    2666 |    2729 |    2783 |    2862 |         |         |
| Pinot noir     |    2695 |    2734 |    2788 |    2838 |    2899 |    2933 |
| Gamay          |    2696 |    2753 |    2793 |    2863 |    2898 |    2954 |
| Merlot         |    2696 |    2732 |    2794 |    2856 |    2904 |    2962 |
| Chardonnay     |    2723 |    2772 |    2813 |    2892 |         |         |
| Pinot gris     |    2752 |    2805 |    2852 |    2857 |    2998 |         |

Read from the full text; the three values quoted elsewhere (Chardonnay 170, Sauvignon 200 [Parker2020b]; Pinot noir 190) match. Pinot noir, Merlot and Chardonnay are among the most reliable estimates (most observations).

**Chasselas is not in the table, by design:** its sugar concentration plateaus around 170 g/L, later increases come from berry dehydration, so the authors omitted it from the classification [Parker2020a, §4.2]. Gamaret and Garanoir are not in the dataset. For these varieties a "date to reach X g/L" has no published threshold, and v1 reasons on veraison (§4).

Sugar to potential alcohol: 210 g/L ≈ 12.5 % vol, 230 g/L ≈ 13.5 % vol; 17 g/L ≈ 1 % vol [vL2019].

## 3. Climate

### 3.1 Local temperature (altitude)

```
T_parcel = T_station − 0.65 × (z_parcel − z_station) / 100        (°C, z in m)
```

0.65 °C per 100 m [vL2019]. _Derived_ check: Neuchâtel (485 m) vs Chaumont (1136 m), mean April–October 1991–2020: 4.31 °C over 651 m = **0.66 °C / 100 m**. Alpine annual values 0.54–0.58, steeper in summer [Rolland2003].

Limits: near the lake and on valley floors, cold-air pooling raises minimum temperatures with altitude [deRésseguier2020]. Slope and aspect have **no published closed-form correction** in this body of work (§7).

### 3.2 Huglin index

```
IH = Σ_{1 Apr}^{30 Sep} [ ((Tmean − 10) + (Tmax − 10)) / 2 ] × k        k = 1.05 for 46–48° N
```

[Huglin1978; k from Tonietto2004, Table 2]. Neuchâtel is at 47.0° N.

Heat needed for about 180–200 g/L [Huglin1978]: 1500 Müller-Thurgau · 1600 Pinot gris, Gamay, Gewürztraminer, Pinot blanc · 1700 Pinot noir, Chardonnay, Sauvignon, Riesling, Sylvaner · 1800 Cabernet franc · 1900 Merlot, Cabernet Sauvignon. Chasselas, Gamaret, Garanoir are not listed.

Classes [Tonietto2004]: ≤1500 very cool · 1500–1800 cool · 1800–2100 temperate · 2100–2400 warm temperate · 2400–3000 warm.

Cool night index (mean September Tmin): ≤12 °C very cool nights · 12–14 cool · 14–18 temperate · >18 warm [Tonietto2004]. Cool nights favour colour and aroma.

_Derived_, Neuchâtel 1991–2020: IH **1708** (cool; sd 161, range 1425–2129), Winkler 1266 °C·day (Region I), cool night index **11.8 °C** (very cool nights).

## 4. Ripening timing

- Ideal ripening window: **10 September – 10 October** (Northern Hemisphere) [vLS2006 as cited in vL2017, vL2019]. One later review cites 10 Sep – 15 Oct for the same source [vL2018]; we use 10 October and keep the variant here.
- Ripening earlier or warmer: more sugar, less organic acid (malic), lower freshness and aromatic complexity, "cooked fruit" profile. Later: unripe, acidic, green [vL2017, vL2019].
- White wines do best under cool ripening [vL2019].
- Warm ripening lowers IBMP (bell pepper), rotundone, linalool; raises TDN (Riesling) and massoia lactone (overripe fruit) [vLD2016].
- Above about 14 % vol is too high for optimum quality for most wines [vLD2016].

v1 places the harvest relative to veraison for every variety; that offset is an assumption and the rule that uses it is marked _estimated_. GSR (§2.1) can replace it later for the varieties in its table, not for Chasselas, Gamaret or Garanoir.

## 5. Water and nitrogen

**Water deficit classes** [vL2009, Table 1]:

| Class              | Stem water potential (MPa) | δ13C (‰)     |
| ------------------ | -------------------------- | ------------ |
| None               | > −0.6                     | < −26        |
| Weak               | −0.6 to −0.9               | −24.5 to −26 |
| Moderate to weak   | −0.9 to −1.1               | −23 to −24.5 |
| Moderate to severe | −1.1 to −1.4               | −21.5 to −23 |
| Severe             | < −1.4                     | > −21.5      |

Mild to moderate deficit: smaller berries, less malic acid, more anthocyanins and tannin; sugar peaks under mild deficit and falls under severe deficit [vL2009]. No deficit: dilution, more acidity [vL2004]. Whites want at most a very mild deficit [vL2019].

Soil water holding capacity ranges from about 50 mm (shallow, stony) to more than 350 mm (deep silty) [vL2018]. We have no measured value for Neuchâtel parcels: v1 estimates it from texture (Swiss Soil Property Map) and labels it _estimated_.

**Nitrogen.** Must yeast-assimilable nitrogen below 140 mg N/L gives neutral, vegetal, bitter whites (Chasselas included); 140–200 low; above 200 correct [Verdenal2024, Bianconi2025]. Not measurable per parcel from open data: documented, not used in v1.

## 6. Candidate rules

`when` uses measurable inputs; `then` is a direction on a profile axis. Only rules marked _v1_ are planned for M3.

| id                     | when                                                | then                                                    | source         | strength   | v1  |
| ---------------------- | --------------------------------------------------- | ------------------------------------------------------- | -------------- | ---------- | --- |
| `altitude-temperature` | parcel altitude ≠ station altitude                  | local T −0.65 °C per 100 m                              | vL2019         | strong     | ✓   |
| `gfv-veraison`         | heat sum from day 60 ≥ F\*(variety)                 | veraison date                                           | Parker2013     | strong     | ✓   |
| `ripening-early`       | estimated ripening before 10 Sep                    | acidity ↓, body ↑, freshness ↓                          | vL2017, vL2019 | strong     | ✓   |
| `ripening-late`        | estimated ripening after 10 Oct                     | acidity ↑, green notes ↑, body ↓                        | vL2017, vL2019 | strong     | ✓   |
| `huglin-suitability`   | IH(parcel, vintage) < Huglin requirement of variety | ripening risk: acidity ↑, green ↑                       | Huglin1978     | indicative | ✓   |
| `cool-nights`          | September mean Tmin ≤ 12 °C                         | colour / aroma potential ↑                              | Tonietto2004   | indicative | ✓   |
| `gsr-sugar`            | heat sum from day 91 ≥ F\*(variety, sugar)          | date a sugar level is reached                           | Parker2020a    | strong     |     |
| `potential-alcohol`    | harvest sugar S                                     | alcohol ≈ S / 16.8 % vol                                | vL2019         | strong     |     |
| `alcohol-cap`          | potential alcohol > 14 %                            | flag: above optimum                                     | vLD2016        | indicative |     |
| `water-moderate-red`   | red, estimated deficit weak to moderate             | tannin ↑, colour ↑, body ↑, malic ↓                     | vL2009, vL2019 | strong     |     |
| `water-none`           | high water capacity / water table                   | dilution, acidity ↑, tannin ↓                           | vL2004, vL2009 | strong     |     |
| `water-severe`         | severe deficit                                      | sugar ↓ (blocked ripening), white thiols ↓              | vL2009, vL2018 | strong     |     |
| `water-white`          | white, deficit above weak                           | aromatic intensity ↓                                    | vL2018, vL2019 | indicative |     |
| `warm-exposure`        | south aspect or shallow stony soil                  | earlier ripening (helps late varieties, risk for early) | vL2018         | indicative |     |
| `nitrogen-white`       | YAN < 140 mg N/L                                    | aroma neutral / vegetal, bitterness                     | Verdenal2024   | strong     |     |
| `nitrogen-red`         | moderate nitrogen                                   | tannin ↑, colour ↑                                      | vL2018, vL2019 | indicative |     |
| `warm-ripening-aromas` | early / warm ripening                               | IBMP, rotundone, linalool ↓; TDN, massoia lactone ↑     | vLD2016        | indicative |     |
| `variety-malic`        | Cabernet Sauvignon vs Merlot / Cabernet franc       | malic acid ≈ 2×                                         | vL2004         | indicative |     |

## 7. Gaps

1. **No GSR threshold** for Chasselas (omitted: sugar plateau near 170 g/L), Gamaret and Garanoir [Parker2020a]. Their ripening stays an estimate from veraison.
2. **Müller-Thurgau** has no GFV parameters; only the Huglin threshold.
3. Swiss GFV values (Garanoir, Gamaret, Pinot noir clones): one site, 9 observations, low EF.
4. **Drinking window, sweetness**: no source; out of v1.
5. **Response functions**: the sources give directions, not magnitudes, for acidity, tannin and aroma. Profile scores are therefore ordinal (−, 0, +), not quantities.
6. End of the ripening window: 10 or 15 October depending on the citing paper; original [vLS2006] not read.
7. **Slope and aspect**: no published temperature or radiation correction from this group; only the direction (south = earlier).
8. **Soil water capacity** for Neuchâtel parcels: no open data (NABODAT restricted; Neuchâtel terroir study 2001–2004 not published).
9. Lapse rate breaks down with cold-air pooling near the lake and valley floors.
10. Our _derived_ Huglin uses daily values where Huglin used monthly means.

## 8. Data

| Data                               | Source                                                                      | Access                                 |
| ---------------------------------- | --------------------------------------------------------------------------- | -------------------------------------- |
| Daily temperature (mean, min, max) | MeteoSwiss SwissMetNet, station NEU (485 m, 47.0001 N 6.9533 E), since 1864 | Open Government Data since 22 May 2025 |
| Terrain                            | swisstopo swissALTI3D                                                       | Open                                   |
| Soil texture (sand, clay), 30 m    | Swiss Soil Property Map, Zenodo 7821650                                     | Open                                   |
| Soil maps, water capacity          | NABODAT; Neuchâtel terroir study 2001–2004                                  | Restricted / not published             |

Daily file: `https://data.geo.admin.ch/ch.meteoschweiz.ogd-smn/neu/ogd-smn_neu_d_historical.csv` (`tre200d0` mean, `tre200dn` min, `tre200dx` max). Attribution: "Source: MeteoSwiss".

## References

- **[Bianconi2025]** Bianconi et al. 2025. _Agrarforschung Schweiz_ 16:179–185. doi:10.34776/afs16-179
- **[deRésseguier2020]** de Rességuier et al. 2020. Temperature variability at local scale in the Bordeaux area. _Front. Plant Sci._ 11:515. [PDF](https://www-iuem.univ-brest.fr/wapps/letg/adviclim/BDX/PDF/Temperature%20variability%20and%20vine%20phenology_Frontiers-2020_deRess-etal.pdf)
- **[Huglin1978]** Huglin P. 1978. Nouveau mode d'évaluation des possibilités héliothermiques d'un milieu viticole. _C. R. Acad. Agric. France_ 64:1117–1126. [PDF](https://www-iuem.univ-brest.fr/wapps/letg/adviclim/BDX/PDF/CR_Acad%c3%a9mie_agriculture_1978_64_Huglin.pdf)
- **[Parker2011]** Parker, García de Cortázar-Atauri, van Leeuwen, Chuine 2011. General phenological model to characterise the timing of flowering and veraison of _Vitis vinifera_ L. _Aust. J. Grape Wine Res._ 17:206–216. doi:10.1111/j.1755-0238.2011.00140.x
- **[Parker2013]** Parker et al. 2013. Classification of varieties for their timing of flowering and veraison using a modelling approach. _Agric. For. Meteorol._ 180:249–264. doi:10.1016/j.agrformet.2013.06.005
- **[Parker2020a]** Parker et al. 2020. Temperature-based grapevine sugar ripeness modelling for a wide range of _Vitis vinifera_ L. cultivars. _Agric. For. Meteorol._ 285–286:107902. doi:10.1016/j.agrformet.2020.107902
- **[Parker2020b]** Parker et al. 2020. _OENO One_ 54(4):955–974. doi:10.20870/oeno-one.2020.54.4.3861
- **[Rolland2003]** Rolland C. 2003. Spatial and seasonal variations of air temperature lapse rates in Alpine regions. _J. Climate_ 16:1032. (Abstract only.)
- **[Tonietto2004]** Tonietto J., Carbonneau A. 2004. A multicriteria climatic classification system for grape-growing regions worldwide. _Agric. For. Meteorol._ 124:81–97. [PDF](https://www.alice.cnptia.embrapa.br/alice/bitstream/doc/1008614/1/1s2.0S0168192304000115main.pdf)
- **[Verdenal2024]** Verdenal et al. 2024. _Agrarforschung Schweiz_ 15:69–76. doi:10.34776/afs15-69
- **[vL2004]** van Leeuwen et al. 2004. Influence of climate, soil, and cultivar on terroir. _Am. J. Enol. Vitic._ 55(3):207–217. (Read via the UC Davis research summary no. 94.)
- **[vL2009]** van Leeuwen et al. 2009. Vine water status is a key factor in grape ripening and vintage quality for red Bordeaux wine. _J. Int. Sci. Vigne Vin_ 43(3):121–134. doi:10.20870/oeno-one.2009.43.3.798
- **[vL2017]** van Leeuwen, Destrac-Irvine 2017. Modified grape composition under climate change conditions requires adaptations in the vineyard. _OENO One_ 51(2):147–154. doi:10.20870/oeno-one.2016.0.0.1647
- **[vL2018]** van Leeuwen, Roby, de Rességuier 2018. Soil-related terroir factors: a review. _OENO One_ 52(2):173–188. doi:10.20870/oeno-one.2018.52.2.2208
- **[vL2019]** van Leeuwen et al. 2019. An update on the impact of climate change in viticulture and potential adaptations. _Agronomy_ 9:514. doi:10.3390/agronomy9090514
- **[vLD2016]** van Leeuwen, Darriet 2016. The impact of climate change on viticulture and wine quality. _J. Wine Economics_ 11(1):150–167. doi:10.1017/jwe.2015.21
- **[vLS2006]** van Leeuwen, Seguin 2006. The concept of terroir in viticulture. _J. Wine Research_ 17(1):1–10. doi:10.1080/09571260600633135 (not read; cited through vL2017, vL2019).
