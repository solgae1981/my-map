(function () {
  "use strict";

  const SEARCH_DEBOUNCE_MS = 450;

  const state = {
    startPlace: null,
    endPlace: null,
    transportMode: "transit",
    generatedUrl: "",
    isLocating: false,
    searchTimers: {
      start: null,
      end: null
    },
    searchSeq: {
      start: 0,
      end: 0
    }
  };

  const elements = {
    startInput: document.getElementById("start-input"),
    startSelected: document.getElementById("start-selected"),
    startCandidates: document.getElementById("start-candidates"),
    currentLocationBtn: document.getElementById("current-location-btn"),
    currentLocationResult: document.getElementById("current-location-result"),
    endInput: document.getElementById("end-input"),
    endSelected: document.getElementById("end-selected"),
    endCandidates: document.getElementById("end-candidates"),
    modeRadios: document.querySelectorAll('input[name="transport-mode"]'),
    searchRouteBtn: document.getElementById("search-route-btn"),
    routeResult: document.getElementById("route-result"),
    routeSummary: document.getElementById("route-summary"),
    naverMapLink: document.getElementById("naver-map-link"),
    copyLinkBtn: document.getElementById("copy-link-btn"),
    shareLinkBtn: document.getElementById("share-link-btn"),
    statusMessage: document.getElementById("status-message")
  };

  let announceTimer = null;

  function announce(message) {
    if (!elements.statusMessage) {
      return;
    }
    if (announceTimer) {
      window.clearTimeout(announceTimer);
    }
    elements.statusMessage.textContent = "";
    announceTimer = window.setTimeout(function () {
      elements.statusMessage.textContent = message;
    }, 30);
  }

  function getFieldNodes(type) {
    if (type === "start") {
      return {
        input: elements.startInput,
        selected: elements.startSelected,
        candidates: elements.startCandidates,
        label: "출발지"
      };
    }
    return {
      input: elements.endInput,
      selected: elements.endSelected,
      candidates: elements.endCandidates,
      label: "도착지"
    };
  }

  function clearSelectedPlace(type) {
    const nodes = getFieldNodes(type);
    if (type === "start") {
      state.startPlace = null;
    } else {
      state.endPlace = null;
    }
    nodes.selected.textContent = "";
    nodes.selected.hidden = true;
  }

  function formatWithRo(text) {
    const trimmed = String(text || "").trim();
    if (!trimmed) {
      return "";
    }
    const lastCode = trimmed.charCodeAt(trimmed.length - 1);
    if (lastCode >= 0xac00 && lastCode <= 0xd7a3) {
      const jongseong = (lastCode - 0xac00) % 28;
      if (jongseong === 0 || jongseong === 8) {
        return trimmed + "로";
      }
      return trimmed + "으로";
    }
    return trimmed + "로";
  }

  function setSelectedPlace(type, place, options) {
    const nodes = getFieldNodes(type);
    const opts = options || {};
    if (type === "start") {
      state.startPlace = place;
    } else {
      state.endPlace = place;
    }
    if (state.searchTimers[type]) {
      window.clearTimeout(state.searchTimers[type]);
      state.searchTimers[type] = null;
    }
    state.searchSeq[type] += 1;

    nodes.input.value = place.name;
    nodes.selected.textContent = place.address
      ? "선택됨: " + place.name + " (" + place.address + ")"
      : "선택됨: " + place.name;
    nodes.selected.hidden = false;
    clearCandidates(type);
    hideRouteResult();

    if (opts.focusInput) {
      nodes.input.focus();
    }
    announce(nodes.label + "가 " + formatWithRo(place.name) + " 설정되었습니다.");
  }

  function clearCandidates(type) {
    const nodes = getFieldNodes(type);
    nodes.candidates.innerHTML = "";
    nodes.candidates.hidden = true;
  }

  function renderCandidates(type, places, options) {
    const nodes = getFieldNodes(type);
    const opts = options || {};
    nodes.candidates.innerHTML = "";

    if (!places || places.length === 0) {
      nodes.candidates.hidden = true;
      if (opts.announceEmpty) {
        announce(
          nodes.label +
            " 검색 결과가 없습니다. 도로명 주소나 가까운 지하철역, 주변 큰 건물 이름으로 다시 입력해 보세요."
        );
      }
      return;
    }

    const list = document.createElement("ul");
    list.className = "candidate-list";

    places.forEach(function (place) {
      const item = document.createElement("li");
      item.className = "candidate-item";

      const button = document.createElement("button");
      button.type = "button";
      button.className = "candidate-btn";

      const nameSpan = document.createElement("span");
      nameSpan.className = "candidate-name";
      nameSpan.textContent = place.name;
      button.appendChild(nameSpan);

      if (place.address && place.address !== place.name) {
        const addressSpan = document.createElement("span");
        addressSpan.className = "candidate-address";
        addressSpan.textContent = place.address;
        button.appendChild(addressSpan);
      }

      button.addEventListener("click", function () {
        setSelectedPlace(type, place, { focusInput: true });
      });

      item.appendChild(button);
      list.appendChild(item);
    });

    nodes.candidates.appendChild(list);
    nodes.candidates.hidden = false;
    if (!opts.silent) {
      announce(nodes.label + " 후보 " + places.length + "건이 있습니다.");
    }
  }

  function runPlaceSearch(type, query, options) {
    const trimmed = String(query || "").trim();
    const opts = options || {};
    if (trimmed.length < 2) {
      clearCandidates(type);
      return Promise.resolve([]);
    }
    if (!window.MapProviders || typeof window.MapProviders.searchPlaces !== "function") {
      return Promise.resolve([]);
    }

    const seq = state.searchSeq[type] + 1;
    state.searchSeq[type] = seq;

    return window.MapProviders.searchPlaces(trimmed)
      .then(function (places) {
        if (state.searchSeq[type] !== seq) {
          return [];
        }
        renderCandidates(type, places, {
          announceEmpty: Boolean(opts.announceEmpty),
          silent: Boolean(opts.silent)
        });
        return places;
      })
      .catch(function () {
        if (state.searchSeq[type] !== seq) {
          return [];
        }
        clearCandidates(type);
        announce("장소 검색 중 오류가 발생했습니다. 잠시 후 다시 시도해 주세요.");
        return [];
      });
  }

  function schedulePlaceSearch(type) {
    const nodes = getFieldNodes(type);
    const value = nodes.input.value.trim();

    if (state.searchTimers[type]) {
      window.clearTimeout(state.searchTimers[type]);
      state.searchTimers[type] = null;
    }

    if (value.length < 2) {
      state.searchSeq[type] += 1;
      clearCandidates(type);
      return;
    }

    state.searchTimers[type] = window.setTimeout(function () {
      state.searchTimers[type] = null;
      runPlaceSearch(type, value, { announceEmpty: false });
    }, SEARCH_DEBOUNCE_MS);
  }

  function renderCurrentLocationResult(items) {
    elements.currentLocationResult.innerHTML = "";

    if (!items || items.length === 0) {
      elements.currentLocationResult.hidden = true;
      return;
    }

    items.forEach(function (item) {
      const block = document.createElement("div");
      block.className = "location-item";

      const text = document.createElement("p");
      text.className = "location-text";
      text.textContent = item.description;
      block.appendChild(text);

      if (item.place) {
        const applyBtn = document.createElement("button");
        applyBtn.type = "button";
        applyBtn.className = "secondary-btn";
        applyBtn.textContent = item.buttonLabel || "출발지로 넣기";
        applyBtn.addEventListener("click", function () {
          setSelectedPlace("start", item.place, { focusInput: false });
        });
        block.appendChild(applyBtn);
      }

      elements.currentLocationResult.appendChild(block);
    });

    elements.currentLocationResult.hidden = false;
  }

  function handleCurrentLocationCheck() {
    if (state.isLocating) {
      announce("현재 위치를 확인하는 중입니다. 잠시만 기다려 주세요.");
      return;
    }

    if (!navigator.geolocation) {
      announce("이 브라우저에서는 현재 위치 기능을 지원하지 않습니다.");
      return;
    }

    state.isLocating = true;
    elements.currentLocationBtn.setAttribute("aria-busy", "true");
    announce("현재 위치를 확인하는 중입니다.");

    navigator.geolocation.getCurrentPosition(
      function (position) {
        const lat = position.coords.latitude;
        const lng = position.coords.longitude;

        window.MapProviders.inspectCurrentLocation(lat, lng)
          .then(function (info) {
            const items = [];
            const currentPlace = info && info.currentPlace;
            const nearestSubway = info && info.nearestSubway;

            if (currentPlace) {
              items.push({
                description: "현재 추정 위치: " + (currentPlace.description || currentPlace.address || currentPlace.name),
                buttonLabel: "현재 위치를 출발지로 넣기",
                place: {
                  name: currentPlace.name || currentPlace.address || "현재 위치",
                  address: currentPlace.address || "",
                  lat: currentPlace.lat,
                  lng: currentPlace.lng
                }
              });
            }

            if (nearestSubway) {
              const distText = window.MapProviders.formatDistance(nearestSubway.distance);
              const subwayLabel = distText
                ? nearestSubway.name + " (" + distText + ")"
                : nearestSubway.name;
              items.push({
                description: "가장 가까운 지하철역: " + subwayLabel,
                buttonLabel: "지하철역을 출발지로 넣기",
                place: {
                  name: nearestSubway.name,
                  address: distText ? "현재 위치에서 " + distText : "",
                  lat: nearestSubway.lat,
                  lng: nearestSubway.lng
                }
              });
            } else {
              items.push({
                description: "반경 1.5km 이내에 확인된 지하철역이 없습니다."
              });
            }

            renderCurrentLocationResult(items);

            if (nearestSubway) {
              announce(
                "현재 위치와 가장 가까운 지하철역 " +
                  nearestSubway.name +
                  " 정보를 확인했습니다. 아래에서 출발지로 넣을 수 있습니다."
              );
            } else {
              announce("현재 위치를 확인했습니다. 아래에서 출발지로 넣을 수 있습니다.");
            }
          })
          .catch(function () {
            announce("위치 정보를 불러오는 중 오류가 발생했습니다. 잠시 후 다시 시도해 주세요.");
          })
          .finally(function () {
            state.isLocating = false;
            elements.currentLocationBtn.removeAttribute("aria-busy");
          });
      },
      function (error) {
        state.isLocating = false;
        elements.currentLocationBtn.removeAttribute("aria-busy");

        if (error && error.code === 1) {
          announce("위치 권한이 거부되었습니다. 브라우저 설정에서 위치 권한을 허용해 주세요.");
        } else if (error && error.code === 2) {
          announce("현재 위치 정보를 가져올 수 없습니다. 잠시 후 다시 시도해 주세요.");
        } else if (error && error.code === 3) {
          announce("위치 확인 시간이 초과되었습니다. 실외나 창가에서 다시 시도해 주세요.");
        } else {
          announce("현재 위치를 확인할 수 없습니다.");
        }
      },
      {
        enableHighAccuracy: true,
        timeout: 12000,
        maximumAge: 30000
      }
    );
  }

  function renderRouteResult(summaryText, url) {
    state.generatedUrl = url;
    elements.routeSummary.textContent = summaryText;
    elements.naverMapLink.href = url;
    elements.shareLinkBtn.hidden = typeof navigator.share !== "function";
    elements.routeResult.hidden = false;
  }

  function hideRouteResult() {
    state.generatedUrl = "";
    elements.routeSummary.textContent = "";
    elements.naverMapLink.href = "#";
    elements.routeResult.hidden = true;
  }

  function ensurePlaceSelectedBeforeRoute(type) {
    const nodes = getFieldNodes(type);
    const currentPlace = type === "start" ? state.startPlace : state.endPlace;
    const rawText = nodes.input.value.trim();

    if (!rawText) {
      announce(nodes.label + "를 입력해 주세요.");
      nodes.input.focus();
      return Promise.resolve(false);
    }

    if (currentPlace) {
      return Promise.resolve(true);
    }

    if (!nodes.candidates.hidden && nodes.candidates.querySelector(".candidate-btn")) {
      announce(nodes.label + " 후보 목록에서 정확한 장소를 선택해 주세요.");
      nodes.input.focus();
      return Promise.resolve(false);
    }

    if (state.searchTimers[type]) {
      window.clearTimeout(state.searchTimers[type]);
      state.searchTimers[type] = null;
    }

    return runPlaceSearch(type, rawText, { announceEmpty: true, silent: true }).then(function (places) {
      if (places.length > 0) {
        announce(
          nodes.label + " 후보 " + places.length + "건을 찾았습니다. 아래 목록에서 정확한 장소를 선택해 주세요."
        );
      }
      nodes.input.focus();
      return false;
    });
  }

  function handleRouteSearch() {
    ensurePlaceSelectedBeforeRoute("start").then(function (startOk) {
      if (!startOk) {
        return;
      }
      ensurePlaceSelectedBeforeRoute("end").then(function (endOk) {
        if (!endOk) {
          return;
        }
        const modeLabel = state.transportMode === "walk" ? "도보" : "대중교통";
        const url = window.MapProviders.buildNaverDirectionsUrl(
          state.startPlace,
          state.endPlace,
          state.transportMode
        );
        const summary =
          "경로 링크 준비됨: " +
          state.startPlace.name +
          "에서 " +
          state.endPlace.name +
          "까지 " +
          modeLabel +
          " 경로";

        renderRouteResult(summary, url);
        elements.routeSummary.focus();
      });
    });
  }

  function fallbackCopyText(text) {
    const helper = document.createElement("textarea");
    helper.value = text;
    helper.setAttribute("readonly", "");
    helper.className = "sr-only";
    document.body.appendChild(helper);
    helper.select();
    let copied = false;
    try {
      copied = document.execCommand("copy");
    } catch (_err) {
      copied = false;
    }
    document.body.removeChild(helper);
    announce(copied ? "링크를 복사했습니다." : "링크 복사에 실패했습니다.");
  }

  function handlePlaceInputChange(type) {
    clearSelectedPlace(type);
    hideRouteResult();
    schedulePlaceSearch(type);
  }

  function handlePlaceInputKeydown(type, event) {
    if (event.key !== "Enter") {
      return;
    }
    event.preventDefault();
    const nodes = getFieldNodes(type);
    if (state.searchTimers[type]) {
      window.clearTimeout(state.searchTimers[type]);
      state.searchTimers[type] = null;
    }
    runPlaceSearch(type, nodes.input.value, { announceEmpty: true });
  }

  function bindEvents() {
    elements.startInput.addEventListener("input", function () {
      handlePlaceInputChange("start");
    });
    elements.startInput.addEventListener("keydown", function (event) {
      handlePlaceInputKeydown("start", event);
    });

    elements.endInput.addEventListener("input", function () {
      handlePlaceInputChange("end");
    });
    elements.endInput.addEventListener("keydown", function (event) {
      handlePlaceInputKeydown("end", event);
    });

    elements.modeRadios.forEach(function (radio) {
      radio.addEventListener("change", function () {
        if (radio.checked) {
          state.transportMode = radio.value;
          hideRouteResult();
        }
      });
    });

    elements.currentLocationBtn.addEventListener("click", handleCurrentLocationCheck);
    elements.searchRouteBtn.addEventListener("click", handleRouteSearch);

    elements.copyLinkBtn.addEventListener("click", function () {
      if (!state.generatedUrl) {
        return;
      }
      if (navigator.clipboard && navigator.clipboard.writeText) {
        navigator.clipboard.writeText(state.generatedUrl).then(
          function () {
            announce("링크를 복사했습니다.");
          },
          function () {
            fallbackCopyText(state.generatedUrl);
          }
        );
      } else {
        fallbackCopyText(state.generatedUrl);
      }
    });

    elements.shareLinkBtn.addEventListener("click", function () {
      if (!state.generatedUrl || typeof navigator.share !== "function") {
        return;
      }
      navigator.share({ url: state.generatedUrl }).catch(function () {
        // 사용자가 공유 창을 취소한 경우 별도 오류를 띄우지 않음
      });
    });
  }

  bindEvents();

  window.MyMapApp = {
    state: state,
    announce: announce,
    renderCandidates: renderCandidates,
    clearCandidates: clearCandidates,
    setSelectedPlace: setSelectedPlace,
    renderCurrentLocationResult: renderCurrentLocationResult,
    renderRouteResult: renderRouteResult,
    hideRouteResult: hideRouteResult,
    runPlaceSearch: runPlaceSearch
  };
})();
