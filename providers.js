(function () {
  "use strict";

  const EARTH_RADIUS_M = 6378137;
  const KOREA_BBOX = "124.5,33.0,132.0,38.9";
  const KOREA_CENTER = { lat: 37.5665, lng: 126.978 };

  function fetchJson(url, timeoutMs) {
    const controller = typeof AbortController === "function" ? new AbortController() : null;
    const timer = controller
      ? window.setTimeout(function () {
          controller.abort();
        }, timeoutMs || 8000)
      : null;

    const options = {
      method: "GET",
      headers: {
        Accept: "application/json"
      }
    };
    if (controller) {
      options.signal = controller.signal;
    }

    return window
      .fetch(url, options)
      .then(function (response) {
        if (!response.ok) {
          throw new Error("HTTP " + response.status);
        }
        return response.json();
      })
      .finally(function () {
        if (timer) {
          window.clearTimeout(timer);
        }
      });
  }

  function calculateDistanceMeters(lat1, lng1, lat2, lng2) {
    const toRad = Math.PI / 180;
    const dLat = (lat2 - lat1) * toRad;
    const dLng = (lng2 - lng1) * toRad;
    const a =
      Math.sin(dLat / 2) * Math.sin(dLat / 2) +
      Math.cos(lat1 * toRad) *
        Math.cos(lat2 * toRad) *
        Math.sin(dLng / 2) *
        Math.sin(dLng / 2);
    const c = 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
    return Math.round(6371000 * c);
  }

  function formatDistance(meters) {
    if (typeof meters !== "number" || !isFinite(meters)) {
      return "";
    }
    if (meters >= 1000) {
      return "약 " + (meters / 1000).toFixed(1) + "km";
    }
    return "약 " + Math.max(1, Math.round(meters)) + "m";
  }

  function formatKoreanAddressFromNominatim(addr) {
    if (!addr || typeof addr !== "object") {
      return "";
    }
    const parts = [];
    const seen = {};
    const fields = [
      addr.province,
      addr.city || addr.county,
      addr.borough || addr.city_district || addr.district,
      addr.suburb || addr.quarter || addr.neighbourhood || addr.town || addr.village,
      addr.road,
      addr.house_number
    ];

    fields.forEach(function (value) {
      const text = String(value || "").trim();
      if (text && !seen[text]) {
        seen[text] = true;
        parts.push(text);
      }
    });

    return parts.join(" ");
  }

  function ensureStationSuffix(name) {
    const trimmed = String(name || "").trim();
    if (!trimmed) {
      return "";
    }
    if (trimmed.endsWith("역")) {
      return trimmed;
    }
    return trimmed + "역";
  }

  function parseSubwayExitQuery(query) {
    const cleaned = String(query || "").trim();
    const match = cleaned.match(/^(.+?역)\s*(\d+)\s*번?\s*출구?$/);
    if (!match) {
      return null;
    }
    return {
      stationQuery: match[1].trim(),
      exitRef: match[2].trim()
    };
  }

  function fetchOsmMapNodes(lat, lng, radiusMeters) {
    const dLat = radiusMeters / 111320;
    const dLng = radiusMeters / (111320 * Math.max(0.2, Math.cos((lat * Math.PI) / 180)));
    const bbox = [
      (lng - dLng).toFixed(5),
      (lat - dLat).toFixed(5),
      (lng + dLng).toFixed(5),
      (lat + dLat).toFixed(5)
    ].join(",");

    const url = "https://api.openstreetmap.org/api/0.6/map.json?bbox=" + encodeURIComponent(bbox);
    return fetchJson(url, 9000).then(function (data) {
      return Array.isArray(data && data.elements) ? data.elements : [];
    });
  }

  function extractSubwayFromOsmElements(elements, refLat, refLng) {
    const entrances = [];
    const stations = [];

    elements.forEach(function (el) {
      if (el.type !== "node" || !el.tags) {
        return;
      }
      if (el.tags.railway === "subway_entrance") {
        entrances.push(el);
      } else if (
        el.tags.railway === "station" ||
        el.tags.station === "subway" ||
        (el.tags.public_transport === "station" && el.tags.subway === "yes")
      ) {
        stations.push(el);
      }
    });

    function findNearestStationName(targetLat, targetLng) {
      let best = null;
      let bestDist = Infinity;
      stations.forEach(function (st) {
        const rawName = (st.tags && (st.tags["name:ko"] || st.tags.name)) || "";
        if (!rawName) {
          return;
        }
        const dist = calculateDistanceMeters(targetLat, targetLng, st.lat, st.lon);
        if (dist < bestDist) {
          bestDist = dist;
          best = rawName;
        }
      });
      return best ? ensureStationSuffix(best) : "";
    }

    const mappedEntrances = entrances
      .map(function (el) {
        const tags = el.tags || {};
        const exitRef = String(tags.ref || "").trim();
        const rawName = String(tags["name:ko"] || tags.name || "").trim();
        const stationName = findNearestStationName(el.lat, el.lon);
        let displayName = rawName;

        if (!displayName || /^\d+$/.test(displayName)) {
          const refText = exitRef || displayName;
          if (stationName && refText) {
            displayName = stationName + " " + refText + "번 출구";
          } else if (stationName) {
            displayName = stationName + " 출구";
          } else if (refText) {
            displayName = "지하철역 " + refText + "번 출구";
          } else {
            displayName = "인근 지하철역 출구";
          }
        } else {
          if (stationName && displayName.indexOf("역") === -1) {
            displayName = stationName + " " + displayName;
          }
          if (exitRef && displayName.indexOf(exitRef) === -1) {
            displayName = displayName + " " + exitRef + "번 출구";
          }
        }

        return {
          name: displayName,
          exitRef: exitRef,
          lat: Number(el.lat),
          lng: Number(el.lon),
          distance: calculateDistanceMeters(refLat, refLng, el.lat, el.lon),
          isEntrance: true
        };
      })
      .sort(function (a, b) {
        return a.distance - b.distance;
      });

    const mappedStations = stations
      .map(function (el) {
        const tags = el.tags || {};
        const rawName = String(tags["name:ko"] || tags.name || "").trim();
        if (!rawName) {
          return null;
        }
        return {
          name: ensureStationSuffix(rawName),
          exitRef: "",
          lat: Number(el.lat),
          lng: Number(el.lon),
          distance: calculateDistanceMeters(refLat, refLng, el.lat, el.lon),
          isEntrance: false
        };
      })
      .filter(Boolean)
      .sort(function (a, b) {
        return a.distance - b.distance;
      });

    return {
      entrances: mappedEntrances,
      stations: mappedStations
    };
  }

  function searchNominatim(query) {
    const params = new URLSearchParams({
      q: query,
      format: "jsonv2",
      addressdetails: "1",
      countrycodes: "kr",
      limit: "6",
      "accept-language": "ko"
    });
    const url = "https://nominatim.openstreetmap.org/search?" + params.toString();

    return fetchJson(url, 8000).then(function (rows) {
      if (!Array.isArray(rows)) {
        return [];
      }
      return rows
        .map(function (row) {
          const address = formatKoreanAddressFromNominatim(row.address);
          const name = String(row.name || "").trim() || address || String(row.display_name || "").split(",")[0].trim();
          const lat = Number(row.lat);
          const lng = Number(row.lon);
          if (!name || !isFinite(lat) || !isFinite(lng)) {
            return null;
          }
          return {
            name: name,
            address: address || String(row.display_name || "").trim(),
            lat: lat,
            lng: lng
          };
        })
        .filter(Boolean);
    });
  }

  function searchPhoton(query) {
    const params = new URLSearchParams({
      q: query,
      lat: String(KOREA_CENTER.lat),
      lon: String(KOREA_CENTER.lng),
      bbox: KOREA_BBOX,
      limit: "6"
    });
    const url = "https://photon.komoot.io/api/?" + params.toString();

    return fetchJson(url, 8000).then(function (data) {
      const features = Array.isArray(data && data.features) ? data.features : [];
      return features
        .map(function (feat) {
          const props = feat.properties || {};
          const coords = feat.geometry && feat.geometry.coordinates;
          if (!Array.isArray(coords) || coords.length < 2) {
            return null;
          }
          if (props.countrycode && String(props.countrycode).toUpperCase() !== "KR") {
            return null;
          }
          const lng = Number(coords[0]);
          const lat = Number(coords[1]);
          const name = String(props.name || props.street || "").trim();
          if (!name || !isFinite(lat) || !isFinite(lng)) {
            return null;
          }
          const addrParts = [props.state, props.city, props.district, props.street, props.housenumber]
            .map(function (v) {
              return String(v || "").trim();
            })
            .filter(Boolean);
          const uniqueAddr = addrParts.filter(function (v, idx) {
            return addrParts.indexOf(v) === idx;
          });
          return {
            name: name,
            address: uniqueAddr.join(" "),
            lat: lat,
            lng: lng
          };
        })
        .filter(Boolean);
    });
  }

  function resolveSubwayExitCandidate(parsed) {
    return searchNominatim(parsed.stationQuery)
      .catch(function () {
        return [];
      })
      .then(function (stationResults) {
        if (!stationResults.length) {
          return searchPhoton(parsed.stationQuery).catch(function () {
            return [];
          });
        }
        return stationResults;
      })
      .then(function (stationResults) {
        if (!stationResults.length) {
          return null;
        }
        const st = stationResults[0];
        return fetchOsmMapNodes(st.lat, st.lng, 320)
          .then(function (elements) {
            const parsedOsm = extractSubwayFromOsmElements(elements, st.lat, st.lng);
            const matched = parsedOsm.entrances.find(function (item) {
              return item.exitRef === parsed.exitRef;
            });
            if (matched) {
              return {
                name: ensureStationSuffix(parsed.stationQuery) + " " + parsed.exitRef + "번 출구",
                address: st.address || "",
                lat: matched.lat,
                lng: matched.lng
              };
            }
            return {
              name: ensureStationSuffix(parsed.stationQuery) + " " + parsed.exitRef + "번 출구",
              address: st.address ? st.address + " (역 기준 위치)" : "역 기준 위치",
              lat: st.lat,
              lng: st.lng
            };
          })
          .catch(function () {
            return {
              name: ensureStationSuffix(parsed.stationQuery) + " " + parsed.exitRef + "번 출구",
              address: st.address || "",
              lat: st.lat,
              lng: st.lng
            };
          });
      });
  }

  function deduplicatePlaces(list, maxCount) {
    const unique = [];
    list.forEach(function (item) {
      if (!item || !item.name) {
        return;
      }
      const exists = unique.some(function (prev) {
        const sameName = prev.name === item.name;
        const closeEnough = calculateDistanceMeters(prev.lat, prev.lng, item.lat, item.lng) < 40;
        return sameName && closeEnough;
      });
      if (!exists) {
        unique.push(item);
      }
    });
    return unique.slice(0, maxCount || 6);
  }

  function searchPlacesViaProxy(baseUrl, query) {
    const cleanBase = baseUrl.replace(/\/+$/, "");
    const url = cleanBase + "/search?q=" + encodeURIComponent(query);
    return fetchJson(url, 8000).then(function (data) {
      return Array.isArray(data && data.places) ? data.places : [];
    });
  }

  function searchPlaces(query) {
    const trimmed = String(query || "").trim();
    if (!trimmed) {
      return Promise.resolve([]);
    }

    const proxyBaseUrl = window.APP_CONFIG && String(window.APP_CONFIG.proxyBaseUrl || "").trim();
    if (proxyBaseUrl) {
      return searchPlacesViaProxy(proxyBaseUrl, trimmed);
    }

    const subwayExitParsed = parseSubwayExitQuery(trimmed);
    const tasks = [
      searchNominatim(trimmed).catch(function () {
        return [];
      }),
      searchPhoton(trimmed).catch(function () {
        return [];
      })
    ];

    if (subwayExitParsed) {
      tasks.unshift(
        resolveSubwayExitCandidate(subwayExitParsed).catch(function () {
          return null;
        })
      );
    }

    return Promise.all(tasks).then(function (results) {
      const merged = [];
      results.forEach(function (entry) {
        if (Array.isArray(entry)) {
          entry.forEach(function (place) {
            merged.push(place);
          });
        } else if (entry) {
          merged.push(entry);
        }
      });
      return deduplicatePlaces(merged, 6);
    });
  }

  function reverseGeocodeNominatim(lat, lng) {
    const params = new URLSearchParams({
      lat: String(lat),
      lon: String(lng),
      format: "jsonv2",
      addressdetails: "1",
      "accept-language": "ko"
    });
    const url = "https://nominatim.openstreetmap.org/reverse?" + params.toString();

    return fetchJson(url, 8000).then(function (data) {
      const address = formatKoreanAddressFromNominatim(data && data.address);
      const spotName = String((data && data.name) || "").trim();
      const displayName = spotName && address.indexOf(spotName) === -1
        ? address + " (" + spotName + ")"
        : address || spotName || "현재 위치";

      return {
        name: spotName || address || "현재 위치",
        address: address || displayName,
        description: displayName,
        lat: lat,
        lng: lng
      };
    });
  }

  function findNearestSubwayViaPhoton(lat, lng) {
    const params = new URLSearchParams({
      lat: String(lat),
      lon: String(lng),
      limit: "25",
      radius: "1.5"
    });
    const url = "https://photon.komoot.io/reverse?" + params.toString();

    return fetchJson(url, 8000).then(function (data) {
      const features = Array.isArray(data && data.features) ? data.features : [];
      const candidates = features
        .map(function (feat) {
          const props = feat.properties || {};
          const coords = feat.geometry && feat.geometry.coordinates;
          if (!Array.isArray(coords) || coords.length < 2) {
            return null;
          }
          const isRail =
            props.osm_key === "railway" &&
            (props.osm_value === "subway_entrance" ||
              props.osm_value === "station" ||
              props.osm_value === "stop");
          if (!isRail || !props.name) {
            return null;
          }
          const itemLng = Number(coords[0]);
          const itemLat = Number(coords[1]);
          return {
            name: ensureStationSuffix(props.name),
            lat: itemLat,
            lng: itemLng,
            distance: calculateDistanceMeters(lat, lng, itemLat, itemLng),
            isEntrance: props.osm_value === "subway_entrance"
          };
        })
        .filter(Boolean)
        .sort(function (a, b) {
          return a.distance - b.distance;
        });

      return candidates[0] || null;
    });
  }

  function findNearestSubway(lat, lng) {
    return fetchOsmMapNodes(lat, lng, 340)
      .then(function (elements) {
        const parsed = extractSubwayFromOsmElements(elements, lat, lng);
        if (parsed.entrances.length > 0) {
          const best = parsed.entrances[0];
          // 출구 노드에 역 이름이 누락된 경우 Photon에서 인근 역 이름을 보완합니다.
          if (best.name.indexOf("지하철역") === 0 || best.name === "인근 지하철역 출구") {
            return findNearestSubwayViaPhoton(lat, lng)
              .catch(function () {
                return null;
              })
              .then(function (fallbackStation) {
                if (fallbackStation && best.exitRef) {
                  best.name = fallbackStation.name + " " + best.exitRef + "번 출구";
                } else if (fallbackStation) {
                  best.name = fallbackStation.name + " 출구";
                }
                return best;
              });
          }
          return best;
        }
        if (parsed.stations.length > 0) {
          return parsed.stations[0];
        }
        return findNearestSubwayViaPhoton(lat, lng).catch(function () {
          return null;
        });
      })
      .catch(function () {
        return findNearestSubwayViaPhoton(lat, lng).catch(function () {
          return null;
        });
      });
  }

  function inspectCurrentLocationViaProxy(baseUrl, lat, lng) {
    const cleanBase = baseUrl.replace(/\/+$/, "");
    const url =
      cleanBase +
      "/nearby?lat=" +
      encodeURIComponent(String(lat)) +
      "&lng=" +
      encodeURIComponent(String(lng));
    return fetchJson(url, 9000);
  }

  function inspectCurrentLocation(lat, lng) {
    const proxyBaseUrl = window.APP_CONFIG && String(window.APP_CONFIG.proxyBaseUrl || "").trim();
    if (proxyBaseUrl) {
      return inspectCurrentLocationViaProxy(proxyBaseUrl, lat, lng);
    }

    return Promise.all([
      reverseGeocodeNominatim(lat, lng).catch(function () {
        return {
          name: "현재 위치",
          address: "위도 " + lat.toFixed(5) + ", 경도 " + lng.toFixed(5),
          description: "현재 좌표 (" + lat.toFixed(5) + ", " + lng.toFixed(5) + ")",
          lat: lat,
          lng: lng
        };
      }),
      findNearestSubway(lat, lng)
    ]).then(function (results) {
      return {
        currentPlace: results[0],
        nearestSubway: results[1]
      };
    });
  }

  function toWebMercator(lat, lng) {
    const clampedLat = Math.max(-85.05112878, Math.min(85.05112878, Number(lat)));
    const x = ((Number(lng) * Math.PI) / 180) * EARTH_RADIUS_M;
    const y = Math.log(Math.tan(((90 + clampedLat) * Math.PI) / 360)) * EARTH_RADIUS_M;
    return {
      x: x.toFixed(6),
      y: y.toFixed(6)
    };
  }

  function sanitizePlaceNameForNaver(name) {
    const cleaned = String(name || "")
      .replace(/[,/]/g, " ")
      .replace(/\s+/g, " ")
      .trim();
    return cleaned || "선택 위치";
  }

  function buildNaverDirectionsUrl(startPlace, endPlace, transportMode) {
    const startMerc = toWebMercator(startPlace.lat, startPlace.lng);
    const endMerc = toWebMercator(endPlace.lat, endPlace.lng);
    const startName = encodeURIComponent(sanitizePlaceNameForNaver(startPlace.name));
    const endName = encodeURIComponent(sanitizePlaceNameForNaver(endPlace.name));
    const mode = transportMode === "walk" ? "walk" : "transit";

    return (
      "https://map.naver.com/p/directions/" +
      startMerc.x +
      "," +
      startMerc.y +
      "," +
      startName +
      "/" +
      endMerc.x +
      "," +
      endMerc.y +
      "," +
      endName +
      "/-/" +
      mode
    );
  }

  window.MapProviders = {
    searchPlaces: searchPlaces,
    inspectCurrentLocation: inspectCurrentLocation,
    buildNaverDirectionsUrl: buildNaverDirectionsUrl,
    formatDistance: formatDistance,
    toWebMercator: toWebMercator,
    parseSubwayExitQuery: parseSubwayExitQuery,
    extractSubwayFromOsmElements: extractSubwayFromOsmElements
  };
})();
