# Route lines against the map roads

No TomTom key here: OSRM routes, and OSRM routes drawn apart to stand for another map.

Metres to the nearest map road going the same way (every 5 m), and for lined-up lines also to the OSRM route.

| Trip | Line | km | to road: median | 95% | 99% | >3 m | to OSRM: median | 99% | max | >3 m | ms |
|---|---|---|---|---|---|---|---|---|---|---|---|
| KLCC to KLIA | osrm | 59.1 | 0.1 | 0.4 | 0.6 | 0.0% |  |  |  |  |  |
| KLCC to KLIA | apart | 59.0 | 2.5 | 6.9 | 8.0 | 42.3% | 2.7 | 8.2 | 10.0 | 45.5% |  |
| KLCC to KLIA | apart-aligned | 59.1 | 0.0 | 0.1 | 0.2 | 0.1% | 0.1 | 0.7 | 14.0 | 0.5% | 148 |
| Mid Valley to Sunway | osrm | 11.2 | 0.1 | 0.4 | 0.6 | 0.0% |  |  |  |  |  |
| Mid Valley to Sunway | apart | 11.1 | 2.5 | 7.3 | 8.2 | 42.1% | 2.6 | 8.2 | 9.0 | 44.6% |  |
| Mid Valley to Sunway | apart-aligned | 11.2 | 0.0 | 0.1 | 0.2 | 0.0% | 0.1 | 0.7 | 2.6 | 0.0% | 48 |
| Bangsar South to Wangsa Maju | osrm | 17.1 | 0.1 | 0.5 | 3.9 | 1.9% |  |  |  |  |  |
| Bangsar South to Wangsa Maju | apart | 17.0 | 2.4 | 6.5 | 7.7 | 39.9% | 2.6 | 7.5 | 8.6 | 42.7% |  |
| Bangsar South to Wangsa Maju | apart-aligned | 17.1 | 0.0 | 0.1 | 0.2 | 0.0% | 0.1 | 3.9 | 5.1 | 2.1% | 53 |
| KL Sentral to Bukit Bintang | osrm | 4.9 | 0.1 | 0.5 | 0.6 | 0.1% |  |  |  |  |  |
| KL Sentral to Bukit Bintang | apart | 4.9 | 2.2 | 7.0 | 8.4 | 37.3% | 2.5 | 8.3 | 9.9 | 42.2% |  |
| KL Sentral to Bukit Bintang | apart-aligned | 4.9 | 0.0 | 0.1 | 0.3 | 0.0% | 0.1 | 0.6 | 0.8 | 0.0% | 21 |
| Putrajaya to Cyberjaya | osrm | 10.6 | 0.1 | 0.5 | 0.6 | 0.0% |  |  |  |  |  |
| Putrajaya to Cyberjaya | apart | 10.5 | 3.0 | 7.2 | 8.9 | 49.7% | 3.0 | 9.0 | 10.3 | 50.0% |  |
| Putrajaya to Cyberjaya | apart-aligned | 10.6 | 0.0 | 0.1 | 0.3 | 0.0% | 0.2 | 0.7 | 6.4 | 0.0% | 22 |
| UTP to Ipoh | osrm | 35.8 | 0.1 | 0.4 | 0.6 | 0.0% |  |  |  |  |  |
| UTP to Ipoh | apart | 35.9 | 2.6 | 6.5 | 7.5 | 43.6% | 2.7 | 7.6 | 9.3 | 44.8% |  |
| UTP to Ipoh | apart-aligned | 35.9 | 0.0 | 0.1 | 0.2 | 0.0% | 0.1 | 0.7 | 9.0 | 0.1% | 50 |
| Ampang to Cheras | osrm | 14.0 | 0.1 | 0.4 | 0.7 | 0.1% |  |  |  |  |  |
| Ampang to Cheras | apart | 13.9 | 2.5 | 7.2 | 8.3 | 40.4% | 2.8 | 8.2 | 11.4 | 46.3% |  |
| Ampang to Cheras | apart-aligned | 14.0 | 0.0 | 0.1 | 0.2 | 0.0% | 0.1 | 4.5 | 8.9 | 1.4% | 23 |
| Damansara to Kepong | osrm | 11.1 | 0.1 | 0.4 | 0.5 | 0.1% |  |  |  |  |  |
| Damansara to Kepong | apart | 11.1 | 2.7 | 6.5 | 7.6 | 44.8% | 2.8 | 7.8 | 8.3 | 46.4% |  |
| Damansara to Kepong | apart-aligned | 11.1 | 0.0 | 0.1 | 0.2 | 0.0% | 0.1 | 0.5 | 0.8 | 0.0% | 25 |
| Shah Alam to Klang | osrm | 12.0 | 0.1 | 0.4 | 0.5 | 0.2% |  |  |  |  |  |
| Shah Alam to Klang | apart | 12.0 | 2.4 | 6.8 | 7.8 | 42.1% | 2.5 | 7.8 | 9.1 | 43.7% |  |
| Shah Alam to Klang | apart-aligned | 12.0 | 0.0 | 0.0 | 0.2 | 0.0% | 0.1 | 0.6 | 13.3 | 0.1% | 23 |
| Jalan Duta to Sungai Buloh | osrm | 15.0 | 0.1 | 0.4 | 0.5 | 0.0% |  |  |  |  |  |
| Jalan Duta to Sungai Buloh | apart | 15.0 | 2.3 | 6.7 | 8.2 | 38.7% | 2.8 | 8.4 | 9.3 | 46.1% |  |
| Jalan Duta to Sungai Buloh | apart-aligned | 15.0 | 0.0 | 0.1 | 0.2 | 0.0% | 0.1 | 0.5 | 1.0 | 0.0% | 35 |

Road tiles fetched: 89, 12.3 MB. Jumps in lined-up lines: 2.

## Worst stretches

- KLCC to KLIA, apart: 340 m more than 3 m off (mean 5.7 m) at 3.03599,101.68486
- KLCC to KLIA, apart-aligned: 145 m more than 3 m off (mean 8.1 m) at 3.14375,101.70754
- KLCC to KLIA, apart-aligned: 120 m more than 3 m off (mean 9.6 m) at 3.01031,101.68327
- Mid Valley to Sunway, apart: 330 m more than 3 m off (mean 5.6 m) at 3.08498,101.62200
- Bangsar South to Wangsa Maju, osrm: 170 m more than 3 m off (mean 3.8 m) at 3.17919,101.70053
- Bangsar South to Wangsa Maju, apart: 190 m more than 3 m off (mean 5.4 m) at 3.17936,101.70057
- Bangsar South to Wangsa Maju, apart-aligned: 170 m more than 3 m off (mean 3.8 m) at 3.17915,101.70055
- Bangsar South to Wangsa Maju, apart-aligned: 150 m more than 3 m off (mean 4.2 m) at 3.18145,101.70147
- Bangsar South to Wangsa Maju, apart-aligned: 25 m more than 3 m off (mean 4.2 m) at 3.13489,101.68474
- KL Sentral to Bukit Bintang, apart: 160 m more than 3 m off (mean 6.4 m) at 3.13177,101.68632
- Putrajaya to Cyberjaya, apart: 325 m more than 3 m off (mean 5.4 m) at 2.92981,101.66168
- UTP to Ipoh, apart: 170 m more than 3 m off (mean 6.6 m) at 4.46335,100.99632
- UTP to Ipoh, apart-aligned: 40 m more than 3 m off (mean 5.5 m) at 4.56611,101.04862
- Ampang to Cheras, apart: 180 m more than 3 m off (mean 5.9 m) at 3.15802,101.75576
- Ampang to Cheras, apart-aligned: 140 m more than 3 m off (mean 6.8 m) at 3.13409,101.77938
- Ampang to Cheras, apart-aligned: 50 m more than 3 m off (mean 4.0 m) at 3.14339,101.77573
- Damansara to Kepong, apart: 155 m more than 3 m off (mean 6.2 m) at 3.18148,101.61925
- Shah Alam to Klang, osrm: 25 m more than 3 m off (mean 14.1 m) at 3.07336,101.51823
- Shah Alam to Klang, apart: 180 m more than 3 m off (mean 5.8 m) at 3.06302,101.50915
- Jalan Duta to Sungai Buloh, apart: 115 m more than 3 m off (mean 10.5 m) at 3.18333,101.66097
