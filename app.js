/* ============================================================
   THE.BINGE.LIBRARY — Application Logic
   TVMaze API · Kanban Board · Drag & Drop · localStorage
   ============================================================ */

(function () {
  "use strict";

  // ─── Constants ──────────────────────────────────────────────
  const TVMAZE_SEARCH_URL = "https://api.tvmaze.com/search/shows";
  const STORAGE_KEY = "binge_library_data";
  const COLUMNS = ["want", "watching", "completed", "discontinued"];
  const COLUMN_LABELS = {
    want: "Want to Watch",
    watching: "Watching",
    completed: "Completed",
    discontinued: "Discontinued",
  };
  const DEBOUNCE_MS = 350;

  // ─── State ──────────────────────────────────────────────────
  let library = {}; // keyed by TVMaze show ID
  let searchTimeout = null;
  let lastSearchResults = []; // cached for re-rendering after add/remove
  let draggedCardId = null;
  let boardSort = "az";
  let currentUsername = "";
  let localIpAddress = "";

  // ─── DOM References ─────────────────────────────────────────
  const $headerSearchInput = document.getElementById("header-search-input");
  const $searchModal = document.getElementById("search-modal");
  const $searchModalClose = document.getElementById("search-modal-close");
  const $modalSearchInput = document.getElementById("modal-search-input");
  const $searchResultsContainer = document.getElementById(
    "search-results-container",
  );
  const $searchStatus = document.getElementById("search-status");
  const $detailModal = document.getElementById("detail-modal");
  const $detailContent = document.getElementById("detail-content");
  const $headerDownloadBtn = document.getElementById("header-download-btn");

  // Google OAuth Configuration
  const GOOGLE_CLIENT_ID = "1057565726429-akjhisk4fo0t12a1ggllimfp5qbeets4.apps.googleusercontent.com";

  // Auth DOM Elements
  const $authOverlay = document.getElementById("auth-overlay");
  const $authError = document.getElementById("auth-error");
  const $headerLogoutBtn = document.getElementById("header-logout-btn");
  const $headerLoginBtn = document.getElementById("header-login-btn");
  const $landingCtaBtn = document.getElementById("landing-cta-btn");
  const $authCloseBtn = document.getElementById("auth-close-btn");
  const $headerUserProfile = document.getElementById("header-user");
  const $headerUserAvatar = document.getElementById("header-user-avatar");
  const $headerUserFallback = document.getElementById("header-user-fallback");

  // ─── Persistence ────────────────────────────────────────────
  function saveSort() {
    try {
      localStorage.setItem(STORAGE_KEY + "_sort", boardSort);
    } catch (e) {
      console.warn("Failed to save sort:", e);
    }
  }

  function loadSort() {
    try {
      const data = localStorage.getItem(STORAGE_KEY + "_sort");
      if (data) {
        boardSort = data;
        if (boardSort === "status") boardSort = "upcoming";
      } else {
        const legacy = localStorage.getItem(STORAGE_KEY + "_sorts");
        if (legacy) {
          const parsed = JSON.parse(legacy);
          boardSort = parsed.want || "az";
          if (boardSort === "status") boardSort = "upcoming";
        }
      }
    } catch (e) {
      console.warn("Failed to load sort:", e);
      boardSort = "az";
    }
  }

  // ─── Authentication & Database Syncing ──────────────────────
  let tokenClient = null;

  function initAuth() {
    // Show auth modal on header login button click
    if ($headerLoginBtn) {
      $headerLoginBtn.addEventListener("click", () => {
        if ($authError) $authError.style.display = "none";
        $authOverlay.classList.add("active");
      });
    }

    // Show auth modal on landing CTA button click
    if ($landingCtaBtn) {
      $landingCtaBtn.addEventListener("click", () => {
        if ($authError) $authError.style.display = "none";
        $authOverlay.classList.add("active");
      });
    }

    // Handle custom Neo-Brutalist Google Sign-In button click
    const $customGoogleBtn = document.getElementById("custom-google-btn");
    if ($customGoogleBtn) {
      $customGoogleBtn.addEventListener("click", () => {
        if ($authError) $authError.style.display = "none";
        if (tokenClient) {
          tokenClient.requestAccessToken({ prompt: "select_account" });
        } else if (window.google && window.google.accounts && window.google.accounts.id) {
          google.accounts.id.prompt();
        }
      });
    }

    // Hide auth modal on close button click
    if ($authCloseBtn) {
      $authCloseBtn.addEventListener("click", () => {
        $authOverlay.classList.remove("active");
      });
    }

    // Hide auth modal on backdrop click
    if ($authOverlay) {
      $authOverlay.addEventListener("click", (e) => {
        if (e.target === $authOverlay) {
          $authOverlay.classList.remove("active");
        }
      });
    }

    // Hide auth modal on Escape key press
    document.addEventListener("keydown", (e) => {
      if (e.key === "Escape" && $authOverlay.classList.contains("active")) {
        $authOverlay.classList.remove("active");
      }
    });

    // Logout Button
    if ($headerLogoutBtn) {
      $headerLogoutBtn.addEventListener("click", () => {
        fetch("api.php?action=logout", { method: "POST" })
          .then(() => {
            library = {};
            currentUsername = "";
            updateUserProfileUI("", "");
            renderBoard();
            updateStats();
            document.body.classList.remove("authenticated");
            $authOverlay.classList.remove("active");
            $headerLogoutBtn.style.display = "none";
            if (window.google && window.google.accounts && window.google.accounts.id) {
              google.accounts.id.disableAutoSelect();
            }
          })
          .catch((err) => {
            console.error("Logout error:", err);
          });
      });
    }

    initGoogleIdentity();
  }

  function updateUserProfileUI(username, picture) {
    if (!$headerUserProfile) return;
    if (username) {
      $headerUserProfile.style.display = "flex";
      $headerUserProfile.title = `@${username}`;

      if (picture && $headerUserAvatar) {
        $headerUserAvatar.referrerPolicy = "no-referrer";
        $headerUserAvatar.crossOrigin = "anonymous";
        $headerUserAvatar.src = picture;
        $headerUserAvatar.style.display = "block";
        if ($headerUserFallback) $headerUserFallback.style.display = "none";
        $headerUserAvatar.onerror = () => {
          console.warn("Avatar failed to load, falling back to initial:", picture);
          $headerUserAvatar.style.display = "none";
          if ($headerUserFallback) {
            $headerUserFallback.textContent = (username || "U").charAt(0).toUpperCase();
            $headerUserFallback.style.display = "flex";
          }
        };
      } else if ($headerUserFallback) {
        if ($headerUserAvatar) $headerUserAvatar.style.display = "none";
        $headerUserFallback.textContent = (username || "U").charAt(0).toUpperCase();
        $headerUserFallback.style.display = "flex";
      }
    } else {
      $headerUserProfile.style.display = "none";
      if ($headerUserAvatar) $headerUserAvatar.src = "";
      if ($headerUserFallback) $headerUserFallback.textContent = "";
    }
  }

  function initGoogleIdentity() {
    function tryInit() {
      if (window.google && window.google.accounts) {
        try {
          if (window.google.accounts.oauth2) {
            tokenClient = google.accounts.oauth2.initTokenClient({
              client_id: GOOGLE_CLIENT_ID,
              scope: "openid email profile https://www.googleapis.com/auth/userinfo.profile",
              callback: (tokenResponse) => {
                if (tokenResponse && tokenResponse.access_token) {
                  handleGoogleAuthSuccess({ access_token: tokenResponse.access_token });
                } else if (tokenResponse && tokenResponse.error) {
                  console.error("Google Auth error:", tokenResponse.error);
                  if ($authError) {
                    $authError.textContent = "Google Sign-In was cancelled or failed.";
                    $authError.style.display = "block";
                  }
                }
              },
            });
          }

          if (window.google.accounts.id) {
            google.accounts.id.initialize({
              client_id: GOOGLE_CLIENT_ID,
              callback: (response) => {
                if (response && response.credential) {
                  handleGoogleAuthSuccess({ id_token: response.credential });
                }
              },
              auto_select: false,
              cancel_on_tap_outside: true,
            });
          }
        } catch (e) {
          console.error("Google Auth init failed:", e);
        }
      } else {
        setTimeout(tryInit, 200);
      }
    }
    tryInit();
  }

  function handleGoogleAuthSuccess(payload) {
    if (!payload) return;
    if ($authError) $authError.style.display = "none";

    fetch("api.php?action=google-auth", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload),
    })
      .then((res) => res.json())
      .then((data) => {
        if (data.error) {
          if ($authError) {
            $authError.textContent = data.error;
            $authError.style.display = "block";
          }
        } else {
          currentUsername = data.username;
          localIpAddress = data.localIp;
          updateUserProfileUI(data.username, data.picture);
          migrateLocalStorage().then(() => {
            fetchLibraryAndRender();
          });
        }
      })
      .catch((err) => {
        console.error("Google Auth error:", err);
        if ($authError) {
          $authError.textContent = "Failed to connect to authentication server.";
          $authError.style.display = "block";
        }
      });
  }

  function checkAuthStatus() {
    fetch("api.php?action=check-auth")
      .then((res) => res.json())
      .then((data) => {
        if (data.authenticated) {
          currentUsername = data.username;
          localIpAddress = data.localIp;
          updateUserProfileUI(data.username, data.picture);
          fetchLibraryAndRender();
        } else {
          currentUsername = "";
          localIpAddress = "";
          updateUserProfileUI("", "");
          document.body.classList.remove("authenticated");
          $authOverlay.classList.remove("active");
          $headerLogoutBtn.style.display = "none";
        }
      })
      .catch(() => {
        currentUsername = "";
        localIpAddress = "";
        updateUserProfileUI("", "");
        document.body.classList.remove("authenticated");
        $authOverlay.classList.remove("active");
        $headerLogoutBtn.style.display = "none";
      });
  }

  function fetchLibraryAndRender() {
    fetch("api.php?action=library")
      .then((res) => {
        if (res.status === 401) {
          currentUsername = "";
          document.body.classList.remove("authenticated");
          $authOverlay.classList.remove("active");
          $headerLogoutBtn.style.display = "none";
          throw new Error("Unauthorized");
        }
        return res.json();
      })
      .then((data) => {
        library = data.library || {};
        document.body.classList.add("authenticated");
        $authOverlay.classList.remove("active");
        if ($headerLogoutBtn) $headerLogoutBtn.style.display = "flex";
        renderBoard();
        updateStats();

        // Update QR code dynamically
        const $qrImage = document.getElementById("board-qr-image");
        if ($qrImage && currentUsername) {
          const baseUrl = window.location.href.split("?")[0].split("#")[0];
          const baseDir = baseUrl.substring(0, baseUrl.lastIndexOf("/") + 1);
          let shareUrl =
            baseDir +
            "api.php?action=share&user=" +
            encodeURIComponent(currentUsername);
          // If accessing locally via localhost/127.0.0.1, replace host with real local IP so scan works on mobile
          if (
            localIpAddress &&
            (window.location.hostname === "localhost" ||
              window.location.hostname === "127.0.0.1")
          ) {
            shareUrl = shareUrl.replace(window.location.host, localIpAddress);
          }
          $qrImage.src =
            "https://api.qrserver.com/v1/create-qr-code/?size=120x120&data=" +
            encodeURIComponent(shareUrl);
        }
      })
      .catch((err) => {
        console.error("Failed to load library:", err);
      });
  }

  function migrateLocalStorage() {
    try {
      const localData = localStorage.getItem(STORAGE_KEY);
      if (localData) {
        const parsed = JSON.parse(localData);
        if (parsed && Object.keys(parsed).length > 0) {
          return fetch("api.php?action=sync-library", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ library: parsed }),
          })
            .then((res) => {
              if (res.ok) {
                localStorage.removeItem(STORAGE_KEY);
                console.log(
                  "Successfully migrated local storage to the database!",
                );
              }
            })
            .catch((err) => {
              console.warn("Failed to migrate local storage:", err);
            });
        }
      }
    } catch (e) {
      console.warn("Error checking local storage migration:", e);
    }
    return Promise.resolve();
  }

  // ─── Data Helpers ───────────────────────────────────────────
  function addShow(showData, column) {
    const show = {
      id: showData.id,
      name: showData.name,
      image: showData.image,
      genres: showData.genres,
      rating: showData.rating,
      status: showData.status,
      network: showData.network,
      summary: showData.summary,
      url: showData.url,
      premiered: showData.premiered,
      column: column,
      addedAt: Date.now(),
      watchedEpisodes: {},
      watchedSeasons: {},
    };

    fetch("api.php?action=add-show", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ showData: show, column }),
    })
      .then((res) => {
        if (!res.ok) throw new Error();
        library[showData.id] = show;
        renderBoard();
        updateStats();
        refreshSearchResults();
      })
      .catch((err) => {
        console.error("Failed to add show:", err);
        alert("Failed to add show to library.");
      });
  }

  function moveShow(id, newColumn) {
    if (library[id]) {
      const proceedMove = () => {
        fetch("api.php?action=move-show", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ showId: id, newColumn }),
        })
          .then((res) => {
            if (!res.ok) throw new Error();
            library[id].column = newColumn;
            renderBoard();
            updateStats();

            // If the details modal is open for this show, re-render it to show updated options
            if (
              $detailModal.classList.contains("active") &&
              $detailContent.dataset.showId === String(id)
            ) {
              openDetailModal(id);
            }
          })
          .catch((err) => {
            console.error("Failed to move show:", err);
            alert("Failed to update show column.");
          });
      };

      if (newColumn === "completed") {
        // Fetch show episodes from TVMaze
        fetch(`https://api.tvmaze.com/shows/${id}/episodes`)
          .then((res) => res.json())
          .then((episodes) => {
            const now = new Date();
            const releasedEpisodeIds = episodes
              .filter((ep) => {
                if (ep.airstamp) {
                  return new Date(ep.airstamp) <= now;
                }
                if (ep.airdate) {
                  return new Date(ep.airdate) <= now;
                }
                return false;
              })
              .map((ep) => ep.id);

            if (releasedEpisodeIds.length > 0) {
              // Update local cache
              library[id].watchedEpisodes = library[id].watchedEpisodes || {};
              releasedEpisodeIds.forEach((epId) => {
                library[id].watchedEpisodes[epId] = true;
              });

              // Update database
              fetch("api.php?action=toggle-season-episodes", {
                method: "POST",
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify({
                  showId: id,
                  episodeIds: releasedEpisodeIds,
                  isChecked: true,
                }),
              })
                .then(() => {
                  proceedMove();
                })
                .catch((err) => {
                  console.error("Failed to sync completed episodes:", err);
                  proceedMove();
                });
            } else {
              proceedMove();
            }
          })
          .catch((err) => {
            console.error("Failed to fetch episodes for completed show:", err);
            proceedMove();
          });
      } else {
        proceedMove();
      }
    }
  }

  function removeShow(id) {
    fetch("api.php?action=delete-show", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ showId: id }),
    })
      .then((res) => {
        if (!res.ok) throw new Error();
        delete library[id];
        renderBoard();
        updateStats();
        refreshSearchResults();
      })
      .catch((err) => {
        console.error("Failed to delete show:", err);
        alert("Failed to delete show.");
      });
  }

  function isInLibrary(id) {
    return !!library[id];
  }

  function getShowColumn(id) {
    return library[id] ? library[id].column : null;
  }

  // ─── TVMaze API ─────────────────────────────────────────────
  function searchShows(query) {
    return fetch(`${TVMAZE_SEARCH_URL}?q=${encodeURIComponent(query)}`)
      .then((res) => {
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        return res.json();
      })
      .then((results) =>
        results.map((r) => ({
          id: r.show.id,
          name: r.show.name,
          image: r.show.image ? r.show.image.medium : null,
          imageOriginal: r.show.image ? r.show.image.original : null,
          genres: r.show.genres || [],
          rating: r.show.rating ? r.show.rating.average : null,
          status: r.show.status || "Unknown",
          network: r.show.network
            ? r.show.network.name
            : r.show.webChannel
              ? r.show.webChannel.name
              : null,
          summary: r.show.summary || "",
          url: r.show.url || "#",
          premiered: r.show.premiered || null,
        })),
      );
  }

  // ─── HTML Helpers ───────────────────────────────────────────
  function stripHtml(html) {
    const tmp = document.createElement("div");
    tmp.innerHTML = html;
    return tmp.textContent || tmp.innerText || "";
  }

  function escapeHtml(text) {
    const div = document.createElement("div");
    div.appendChild(document.createTextNode(text));
    return div.innerHTML;
  }

  function formatOrdinalDate(dateStr, includeYear = false) {
    if (!dateStr || typeof dateStr !== "string") return "";
    const parts = dateStr.split("-");
    if (parts.length !== 3) return "";
    const year = parseInt(parts[0], 10);
    const month = parseInt(parts[1], 10);
    const day = parseInt(parts[2], 10);
    if (isNaN(year) || isNaN(month) || isNaN(day) || month < 1 || month > 12 || day < 1 || day > 31) {
      return "";
    }
    const months = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
    let suffix = "th";
    if (day < 11 || day > 13) {
      if (day % 10 === 1) suffix = "st";
      else if (day % 10 === 2) suffix = "nd";
      else if (day % 10 === 3) suffix = "rd";
    }
    const base = `${day}${suffix} ${months[month - 1]}`;
    return includeYear ? `${base}, ${year}` : base;
  }

  function formatShortDate(dateStr) {
    return formatOrdinalDate(dateStr, false) || "TBA";
  }

  function checkNextEpisode(showId) {
    const show = library[showId];
    if (!show || !show.status || show.status.toLowerCase() !== "running")
      return;

    // Check if we already checked today
    const twelveHours = 12 * 60 * 60 * 1000;
    if (
      show.nextEpisodeCheckDate &&
      Date.now() - show.nextEpisodeCheckDate < twelveHours
    ) {
      return;
    }

    fetch(`https://api.tvmaze.com/shows/${showId}?embed=nextepisode`)
      .then((res) => {
        if (!res.ok) throw new Error();
        return res.json();
      })
      .then((data) => {
        show.nextEpisodeCheckDate = Date.now();
        if (data._embedded && data._embedded.nextepisode) {
          show.nextEpisodeDate = data._embedded.nextepisode.airdate;
        } else {
          show.nextEpisodeDate = null;
        }

        fetch("api.php?action=update-next-episode", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            showId,
            nextEpisodeCheckDate: show.nextEpisodeCheckDate,
            nextEpisodeDate: show.nextEpisodeDate,
          }),
        });

        // Update the card UI if it exists in the DOM
        const el = document.querySelector(
          `.show-card__washi[data-show-id="${showId}"]`,
        );
        if (el) {
          const nextDate = show.nextEpisodeDate
            ? formatShortDate(show.nextEpisodeDate)
            : "TBA";
          el.textContent = `RUNNING · ${nextDate}`;
        }
      })
      .catch(() => {
        show.nextEpisodeCheckDate = Date.now();
        fetch("api.php?action=update-next-episode", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            showId,
            nextEpisodeCheckDate: show.nextEpisodeCheckDate,
            nextEpisodeDate: show.nextEpisodeDate || null,
          }),
        });
      });
  }

  function getGenreHsl(genreName) {
    const isDark = false;
    const clean = genreName.toLowerCase().trim().replace(" ", "-");
    const predefined = {
      drama: { h: 48, s: 80, l: isDark ? 20 : 90 },
      comedy: { h: 11, s: 80, l: isDark ? 20 : 90 },
      action: { h: 360, s: 80, l: isDark ? 20 : 92 },
      adventure: { h: 339, s: 80, l: isDark ? 20 : 92 },
      romance: { h: 42, s: 80, l: isDark ? 20 : 88 },
      thriller: { h: 245, s: 70, l: isDark ? 25 : 94 },
      horror: { h: 200, s: 15, l: isDark ? 20 : 85 },
      supernatural: { h: 180, s: 60, l: isDark ? 20 : 90 },
      mystery: { h: 210, s: 60, l: isDark ? 20 : 90 },
      "science-fiction": { h: 160, s: 60, l: isDark ? 20 : 90 },
      sci_fi: { h: 160, s: 60, l: isDark ? 20 : 90 },
      anime: { h: 300, s: 60, l: isDark ? 20 : 92 },
      fantasy: { h: 270, s: 60, l: isDark ? 20 : 94 },
      crime: { h: 5, s: 60, l: isDark ? 20 : 90 },
      uncategorized: { h: 210, s: 15, l: isDark ? 20 : 92 },
    };

    if (predefined[clean]) {
      return predefined[clean];
    }

    let hash = 0;
    for (let i = 0; i < clean.length; i++) {
      hash = clean.charCodeAt(i) + ((hash << 5) - hash);
    }
    const h = Math.abs(hash) % 360;
    const s = 55 + (Math.abs(hash >> 3) % 15);
    const l = isDark
      ? 20 + (Math.abs(hash >> 6) % 8)
      : 85 + (Math.abs(hash >> 6) % 8);
    return { h, s, l };
  }

  // ─── Render Board ───────────────────────────────────────────
  function renderBoard() {
    COLUMNS.forEach((col) => {
      const container = document.getElementById(`cards-${col}`);
      container.innerHTML = "";

      const shows = Object.values(library).filter((s) => s.column === col);
      const currentSort = boardSort || "az";

      let upcomingShows = [];
      let otherShows = [];

      if (currentSort === "upcoming") {
        shows.forEach((show) => {
          const isRunning =
            show.status && show.status.toLowerCase() === "running";
          if (isRunning) {
            upcomingShows.push(show);
          } else {
            otherShows.push(show);
          }
        });
      } else {
        otherShows = shows;
      }

      // 1. Render Upcoming Shows at the very top (irrespective of their actual genres)
      if (upcomingShows.length > 0) {
        const isDark = false;
        const labelBg = "hsl(54, 100%, 81%)";
        const genreGroup = document.createElement("div");
        genreGroup.className = "kanban-genre-group";
        genreGroup.innerHTML = `
          <div class="kanban-genre-group__header">
            <span class="kanban-genre-group__label" style="background-color: ${labelBg}">Upcoming</span>
          </div>
          <div class="kanban-genre-group__cards"></div>
        `;
        const cardsContainer = genreGroup.querySelector(
          ".kanban-genre-group__cards",
        );

        // Sort upcoming shows alphabetically by title
        upcomingShows.sort((a, b) => a.name.localeCompare(b.name));
        upcomingShows.forEach((show) => {
          cardsContainer.appendChild(createShowCard(show));
        });

        container.appendChild(genreGroup);
      }

      // 2. Group and render the remaining shows by the LAST genre
      const groups = {};
      otherShows.forEach((show) => {
        const genre =
          show.genres && show.genres.length > 0
            ? show.genres[show.genres.length - 1]
            : "Uncategorized";
        if (!groups[genre]) {
          groups[genre] = [];
        }
        groups[genre].push(show);
      });

      // Sort genres alphabetically
      const sortedGenres = Object.keys(groups).sort((a, b) =>
        a.localeCompare(b),
      );

      sortedGenres.forEach((genre) => {
        const hsl = getGenreHsl(genre);
        const labelBg = `hsl(${hsl.h}, ${hsl.s}%, ${hsl.l}%)`;

        const genreGroup = document.createElement("div");
        genreGroup.className = "kanban-genre-group";

        genreGroup.innerHTML = `
          <div class="kanban-genre-group__header">
            <span class="kanban-genre-group__label" style="background-color: ${labelBg}">${escapeHtml(genre)}</span>
          </div>
          <div class="kanban-genre-group__cards"></div>
        `;

        const cardsContainer = genreGroup.querySelector(
          ".kanban-genre-group__cards",
        );

        // Sort other shows based on selected sort preference (Upcoming uses A-Z for other shows)
        let sortedShows = [...groups[genre]];
        if (currentSort === "az" || currentSort === "upcoming") {
          sortedShows.sort((a, b) => a.name.localeCompare(b.name));
        } else if (currentSort === "za") {
          sortedShows.sort((a, b) => b.name.localeCompare(a.name));
        }

        sortedShows.forEach((show) => {
          cardsContainer.appendChild(createShowCard(show));
        });

        container.appendChild(genreGroup);
      });
    });
  }

  function createShowCard(show) {
    const card = document.createElement("div");
    card.className = "show-card";
    card.draggable = true;
    card.dataset.showId = show.id;

    const posterHtml = show.image
      ? `<img class="show-card__poster" src="${escapeHtml(show.image)}" alt="${escapeHtml(show.name)}" loading="lazy" />`
      : `<div class="show-card__poster--placeholder">▶</div>`;

    const yearText = show.premiered ? show.premiered.slice(0, 4) : "";
    const ratingHtml = show.rating
      ? `<span class="show-card__rating">★ ${show.rating}</span>`
      : "";

    const isRunning = show.status && show.status.toLowerCase() === "running";
    let washiHtml = "";
    if (isRunning) {
      const nextDate = show.nextEpisodeDate
        ? formatShortDate(show.nextEpisodeDate)
        : "TBA";
      washiHtml = `<div class="show-card__washi" data-show-id="${show.id}">RUNNING · ${nextDate}</div>`;
      checkNextEpisode(show.id);
    }

    card.innerHTML = `
      ${washiHtml}
      ${posterHtml}
      <div class="show-card__body">
        <div class="show-card__title">${escapeHtml(show.name)}</div>
        <div class="show-card__meta">
          ${yearText ? `<span class="show-card__year">${yearText}</span>` : ""}
          ${ratingHtml}
        </div>
      </div>
    `;

    // Click to open detail
    card.addEventListener("click", (e) => {
      openDetailModal(show.id);
    });

    // Drag events
    card.addEventListener("dragstart", (e) => {
      draggedCardId = show.id;
      card.classList.add("dragging");
      e.dataTransfer.effectAllowed = "move";
      e.dataTransfer.setData("text/plain", show.id);
    });

    card.addEventListener("dragend", () => {
      card.classList.remove("dragging");
      draggedCardId = null;
      document
        .querySelectorAll(".kanban-column")
        .forEach((col) => col.classList.remove("drag-over"));
    });

    return card;
  }

  // ─── Stats ──────────────────────────────────────────────────
  function updateStats() {
    COLUMNS.forEach((col) => {
      const count = Object.values(library).filter(
        (s) => s.column === col,
      ).length;
      const el = document.getElementById(`column-count-${col}`);
      if (el) {
        animateCounter(el, count);
      }
    });

    const totalSeries = Object.keys(library).length;

    // Update header local date and total count badge
    updateHeaderLocalDate();
    const $headerTotalCount = document.getElementById("header-total-count");
    if ($headerTotalCount) {
      $headerTotalCount.textContent = `TOTAL : ${totalSeries}`;
    }
  }

  function updateHeaderLocalDate() {
    const $headerLocalDate = document.getElementById("header-local-date");
    if (!$headerLocalDate) return;
    const now = new Date();
    const yyyy = now.getFullYear();
    const mm = String(now.getMonth() + 1).padStart(2, "0");
    const dd = String(now.getDate()).padStart(2, "0");
    $headerLocalDate.textContent = formatOrdinalDate(`${yyyy}-${mm}-${dd}`, true);
  }

  function animateCounter(el, target) {
    const current = parseInt(el.textContent, 10) || 0;
    if (current === target) return;

    const diff = target - current;
    const steps = Math.min(Math.abs(diff), 10);
    const stepTime = 150 / steps;
    let i = 0;

    const interval = setInterval(() => {
      i++;
      const value = Math.round(current + (diff * i) / steps);
      el.textContent = value;
      if (i >= steps) {
        clearInterval(interval);
        el.textContent = target;
      }
    }, stepTime);
  }

  // ─── Drag & Drop on Columns ─────────────────────────────────
  function initDragDrop() {
    document.querySelectorAll(".kanban-column").forEach((colEl) => {
      const cardsContainer = colEl.querySelector(".kanban-column__cards");

      colEl.addEventListener("dragover", (e) => {
        e.preventDefault();
        e.dataTransfer.dropEffect = "move";
        colEl.classList.add("drag-over");
      });

      colEl.addEventListener("dragenter", (e) => {
        e.preventDefault();
        colEl.classList.add("drag-over");
      });

      colEl.addEventListener("dragleave", (e) => {
        // Only remove if leaving the column entirely
        if (!colEl.contains(e.relatedTarget)) {
          colEl.classList.remove("drag-over");
        }
      });

      colEl.addEventListener("drop", (e) => {
        e.preventDefault();
        colEl.classList.remove("drag-over");
        const showId = e.dataTransfer.getData("text/plain");
        const targetColumn = colEl.dataset.column;
        if (showId && targetColumn && library[showId]) {
          moveShow(showId, targetColumn);
        }
      });
    });
  }

  // ─── Search Modal ───────────────────────────────────────────
  function openSearchModal() {
    $searchModal.classList.add("active");
    document.body.style.overflow = "hidden";
    setTimeout(() => $modalSearchInput.focus(), 100);
  }

  function closeSearchModal() {
    $searchModal.classList.remove("active");
    document.body.style.overflow = "";
    $modalSearchInput.value = "";
  }

  $headerSearchInput.addEventListener("click", openSearchModal);
  $headerSearchInput.addEventListener("focus", (e) => {
    e.target.blur();
    openSearchModal();
  });

  $searchModalClose.addEventListener("click", closeSearchModal);

  $searchModal.addEventListener("click", (e) => {
    if (e.target === $searchModal) closeSearchModal();
  });

  // Debounced search
  $modalSearchInput.addEventListener("input", () => {
    clearTimeout(searchTimeout);
    const query = $modalSearchInput.value.trim();

    if (query.length < 2) {
      $searchResultsContainer.innerHTML =
        '<p class="modal__status">Type at least 2 characters to search</p>';
      return;
    }

    $searchResultsContainer.innerHTML =
      '<p class="modal__status loading-pulse">Searching TVMaze...</p>';

    searchTimeout = setTimeout(() => {
      searchShows(query)
        .then((results) => {
          if (results.length === 0) {
            lastSearchResults = [];
            $searchResultsContainer.innerHTML =
              '<p class="modal__status">No shows found. Try a different query.</p>';
            return;
          }
          lastSearchResults = results;
          renderSearchResults(results);
        })
        .catch((err) => {
          console.error("Search error:", err);
          $searchResultsContainer.innerHTML =
            '<p class="modal__status">Search failed. Please try again.</p>';
        });
    }, DEBOUNCE_MS);
  });

  function renderSearchResults(results) {
    const grid = document.createElement("div");
    grid.className = "search-results";

    results.forEach((show) => {
      grid.appendChild(createSearchCard(show));
    });

    $searchResultsContainer.innerHTML = "";
    $searchResultsContainer.appendChild(grid);
  }

  // Re-render current search results to sync add/remove state
  function refreshSearchResults() {
    if (
      lastSearchResults.length > 0 &&
      $searchModal.classList.contains("active")
    ) {
      renderSearchResults(lastSearchResults);
    }
  }

  function createSearchCard(show) {
    const card = document.createElement("div");
    card.className = "search-card";

    const inLib = isInLibrary(show.id);
    const currentCol = getShowColumn(show.id);

    const posterHtml = show.image
      ? `<img class="search-card__poster" src="${escapeHtml(show.image)}" alt="${escapeHtml(show.name)}" loading="lazy" />`
      : `<div class="search-card__poster--placeholder">▶</div>`;

    const networkText = show.network ? show.network : "";
    const yearText = show.premiered ? show.premiered.slice(0, 4) : "";
    const detailParts = [yearText, networkText, show.status].filter(Boolean);

    const genresHtml = show.genres
      .slice(0, 3)
      .map(
        (g) => `<span class="search-card__genre-tag">${escapeHtml(g)}</span>`,
      )
      .join("");

    const ratingText = show.rating ? `★ ${show.rating}` : "";

    const addBtnTitle = inLib
      ? `In: ${COLUMN_LABELS[currentCol]} (Click to remove)`
      : "Add to Want to Watch";

    card.innerHTML = `
      ${posterHtml}
      <div class="search-card__info">
        <div class="search-card__title">${escapeHtml(show.name)}</div>
        <div class="search-card__detail">${escapeHtml(detailParts.join(" · "))}${ratingText ? " · " + ratingText : ""}</div>
        <div class="search-card__genres">${genresHtml}</div>
      </div>
      <div class="search-card__actions">
        <label class="todo-item search-card-todo" title="${addBtnTitle}">
          <input type="checkbox" class="todo-checkbox search-card-checkbox" data-show-id="${show.id}" ${inLib ? "checked" : ""} />
          <span class="todo-custom-checkbox"></span>
        </label>
      </div>
    `;

    // Toggle add/remove from library
    const checkbox = card.querySelector(".search-card-checkbox");
    checkbox.addEventListener("change", (e) => {
      e.stopPropagation();
      if (checkbox.checked) {
        addShow(show, "want");
      } else {
        removeShow(show.id);
      }
    });

    return card;
  }

  // ─── Detail Modal ───────────────────────────────────────────
  function openDetailModal(showId) {
    const show = library[showId];
    if (!show) return;

    $detailContent.dataset.showId = showId;

    const posterHtml = show.image
      ? `<img class="detail__poster" src="${escapeHtml(show.image)}" alt="${escapeHtml(show.name)}" />`
      : `<div class="detail__poster--placeholder">▶</div>`;

    const ratingBadge = show.rating
      ? `<span class="detail__badge detail__badge--rating">★ ${show.rating}</span>`
      : "";

    const statusBadge = `<span class="detail__badge detail__badge--status">${escapeHtml(show.status)}</span>`;

    const networkBadge = show.network
      ? `<span class="detail__badge">${escapeHtml(show.network)}</span>`
      : "";

    const premieredBadge = show.premiered
      ? `<span class="detail__badge">${escapeHtml(show.premiered.slice(0, 4))}</span>`
      : "";

    const summaryText = show.summary
      ? stripHtml(show.summary)
      : "No summary available.";

    const currentCol = show.column || "want";
    const otherCols = COLUMNS.filter((col) => col !== currentCol);
    const moveOptionsHtml = otherCols
      .map((col) => {
        const dotColor = `var(--col-${col})`;
        return `<button class="detail-move-item" data-column="${col}">
        <span class="category-dot" style="background-color: ${dotColor};"></span>
        ${COLUMN_LABELS[col]}
      </button>`;
      })
      .join("");

    $detailContent.innerHTML = `
      <div class="detail__header-bar">
        <h2 class="detail__header-title">Show Details</h2>
        <div class="detail__header-actions">
          <div class="detail-move-dropdown">
            <button class="detail__move-btn" id="detail-move-btn" title="Move to another category" aria-haspopup="true" aria-expanded="false">
              <svg xmlns="http://www.w3.org/2000/svg" width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round">
                <line x1="5" y1="12" x2="19" y2="12"></line>
                <polyline points="12 5 19 12 12 19"></polyline>
              </svg>
            </button>
            <div class="detail-move-menu" id="detail-move-menu">
              ${moveOptionsHtml}
            </div>
          </div>
          <button class="detail__close-btn" data-action="close" title="Close details">✕</button>
        </div>
      </div>
      <div class="detail__top">
        ${posterHtml}
        <div class="detail__info">
          <h3 class="detail__title">${escapeHtml(show.name)}</h3>
          <div class="detail__meta-rows">
            <div class="detail__meta-row">${ratingBadge}${statusBadge}</div>
            <div class="detail__meta-row">${networkBadge}${premieredBadge}</div>
          </div>
        </div>
      </div>
      <p class="detail__summary">${escapeHtml(summaryText)}</p>
      <div class="detail__seasons" id="detail-seasons">
        <p class="detail__seasons-loading loading-pulse">Loading seasons...</p>
      </div>
      <div class="detail__actions">
        <a class="detail__link" href="${escapeHtml(show.url)}" target="_blank" rel="noopener noreferrer">View on TVMaze →</a>
        <button class="detail__action-btn detail__action-btn--delete" data-action="remove" data-show-id="${showId}">Delete Show</button>
      </div>
    `;

    // Wire up close button
    $detailContent
      .querySelector('[data-action="close"]')
      .addEventListener("click", () => {
        closeDetailModal();
      });

    // Wire up move button and dropdown options
    const $moveBtn = $detailContent.querySelector("#detail-move-btn");
    const $moveMenu = $detailContent.querySelector("#detail-move-menu");
    if ($moveBtn && $moveMenu) {
      $moveBtn.addEventListener("click", (e) => {
        e.stopPropagation();
        $moveMenu.classList.toggle("active");
        $moveBtn.setAttribute(
          "aria-expanded",
          $moveMenu.classList.contains("active"),
        );
      });

      $moveMenu.querySelectorAll(".detail-move-item").forEach((item) => {
        item.addEventListener("click", (e) => {
          e.stopPropagation();
          const targetCol = item.dataset.column;
          moveShow(showId, targetCol);
        });
      });
    }

    // Wire up delete button
    $detailContent
      .querySelector('[data-action="remove"]')
      .addEventListener("click", () => {
        removeShow(showId);
        closeDetailModal();
      });

    // Fetch seasons and episodes
    fetchEpisodesAndRender(showId, show.status);

    $detailModal.classList.add("active");
    document.body.style.overflow = "hidden";
  }

  function fetchEpisodesAndRender(showId, showStatus) {
    fetch(`https://api.tvmaze.com/shows/${showId}/episodes`)
      .then((res) => res.json())
      .then((episodes) => {
        const container = document.getElementById("detail-seasons");
        if (!container) return;

        if (!episodes || episodes.length === 0) {
          container.innerHTML =
            '<p class="detail__seasons-empty">No episode data available.</p>';
          return;
        }

        // Group by season
        const episodesBySeason = {};
        episodes.forEach((ep) => {
          if (ep.season === null || ep.season === undefined) return;
          if (!episodesBySeason[ep.season]) {
            episodesBySeason[ep.season] = [];
          }
          episodesBySeason[ep.season].push(ep);
        });

        const sortedSeasons = Object.keys(episodesBySeason).sort(
          (a, b) => Number(a) - Number(b),
        );

        const isRunning = showStatus && showStatus.toLowerCase() === "running";
        if (isRunning && sortedSeasons.length > 0) {
          const maxSeasonNum = Math.max(...sortedSeasons.map(Number));
          const nextSeasonNum = maxSeasonNum + 1;
          sortedSeasons.push(String(nextSeasonNum));
          episodesBySeason[nextSeasonNum] = []; // future season placeholder
        }

        const show = library[showId];
        show.watchedEpisodes = show.watchedEpisodes || {};
        show.watchedSeasons = show.watchedSeasons || {};

        const accordionHtml = sortedSeasons
          .map((seasonNum) => {
            const eps = episodesBySeason[seasonNum];
            let episodeRowsHtml = "";
            let metaText = "";

            if (eps.length === 0) {
              episodeRowsHtml = `<div class="detail__episode-row">
                <span class="detail__episode-num">TBA</span>
                <span class="detail__episode-name" style="color: var(--text-muted); font-style: italic;">Episodes to be announced</span>
              </div>`;
              metaText = "TBA episodes";
            } else {
              const sortedEps = eps.sort(
                (a, b) => (a.number || 0) - (b.number || 0),
              );
              episodeRowsHtml = sortedEps
                .map((ep) => {
                  const epNum =
                    ep.number !== null
                      ? `E${String(ep.number).padStart(2, "0")}`
                      : "E??";
                  const airDate = ep.airdate ? formatOrdinalDate(ep.airdate, true) : "";
                  const isWatched = !!show.watchedEpisodes[ep.id];
                  return `<div class="detail__episode-row">
                    <label class="todo-item">
                      <input type="checkbox" class="todo-checkbox episode-checkbox" data-episode-id="${ep.id}" data-season-num="${seasonNum}" ${isWatched ? "checked" : ""} />
                      <span class="todo-custom-checkbox"></span>
                    </label>
                    <span class="detail__episode-num">${epNum}</span>
                    <span class="detail__episode-name">${escapeHtml(ep.name || "Untitled")}</span>
                    ${airDate ? `<span class="detail__episode-date">${airDate}</span>` : ""}
                  </div>`;
                })
                .join("");
              metaText = `${sortedEps.length} episodes`;
            }

            // Determine if season is fully checked
            let isSeasonChecked = false;
            if (eps.length === 0) {
              isSeasonChecked = !!show.watchedSeasons[seasonNum];
            } else {
              const totalEps = eps.length;
              const watchedEpsCount = eps.filter(
                (ep) => !!show.watchedEpisodes[ep.id],
              ).length;
              isSeasonChecked = watchedEpsCount === totalEps && totalEps > 0;
            }

            return `<div class="detail__season-accordion">
              <div class="detail__season-header">
                <label class="todo-item season-todo">
                  <input type="checkbox" class="todo-checkbox season-checkbox" data-season-num="${seasonNum}" ${isSeasonChecked ? "checked" : ""} />
                  <span class="todo-custom-checkbox"></span>
                </label>
                <button class="detail__season-toggle" data-season="${seasonNum}">
                  <span class="detail__season-toggle-title">Season ${seasonNum}</span>
                  <span class="detail__season-toggle-meta">${metaText}</span>
                  <span class="detail__season-toggle-icon">▼</span>
                </button>
              </div>
              <div class="detail__episode-list" style="display: none;">
                ${episodeRowsHtml}
              </div>
            </div>`;
          })
          .join("");

        container.innerHTML = `
          <h4 class="detail__seasons-title">Seasons & Episodes</h4>
          <div class="detail__seasons-accordion-container">${accordionHtml}</div>
        `;

        // Apply indeterminate states to season checkboxes on load
        container.querySelectorAll(".season-checkbox").forEach((checkbox) => {
          const sNum = checkbox.dataset.seasonNum;
          const eps = episodesBySeason[sNum];
          if (eps && eps.length > 0) {
            const totalEps = eps.length;
            const watchedEpsCount = eps.filter(
              (ep) => !!show.watchedEpisodes[ep.id],
            ).length;
            if (watchedEpsCount > 0 && watchedEpsCount < totalEps) {
              checkbox.indeterminate = true;
            }
          }
        });

        // Add event listeners to toggles
        container.querySelectorAll(".detail__season-toggle").forEach((btn) => {
          btn.addEventListener("click", () => {
            const list = btn.parentElement.nextElementSibling;
            const icon = btn.querySelector(".detail__season-toggle-icon");
            const isOpen = list.style.display !== "none";

            if (isOpen) {
              list.style.display = "none";
              icon.textContent = "▼";
            } else {
              list.style.display = "flex";
              icon.textContent = "▲";
            }
          });
        });

        // Add event listener to season checkboxes
        container.querySelectorAll(".season-checkbox").forEach((checkbox) => {
          checkbox.addEventListener("change", () => {
            const sNum = checkbox.dataset.seasonNum;
            const isChecked = checkbox.checked;
            const eps = episodesBySeason[sNum];

            show.watchedSeasons = show.watchedSeasons || {};
            show.watchedEpisodes = show.watchedEpisodes || {};

            if (!eps || eps.length === 0) {
              show.watchedSeasons[sNum] = isChecked;
              fetch("api.php?action=toggle-season", {
                method: "POST",
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify({
                  showId: show.id,
                  seasonNumber: parseInt(sNum, 10),
                  isChecked,
                }),
              });
            } else {
              const epIds = eps.map((e) => e.id);
              eps.forEach((ep) => {
                show.watchedEpisodes[ep.id] = isChecked;
              });
              fetch("api.php?action=toggle-season-episodes", {
                method: "POST",
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify({
                  showId: show.id,
                  episodeIds: epIds,
                  isChecked,
                }),
              });
              // Update DOM checkboxes for episodes in this season
              const accordion = checkbox.closest(".detail__season-accordion");
              accordion
                .querySelectorAll(".episode-checkbox")
                .forEach((epCheckbox) => {
                  epCheckbox.checked = isChecked;
                });
            }
          });
        });

        // Add event listener to episode checkboxes
        container.querySelectorAll(".episode-checkbox").forEach((checkbox) => {
          checkbox.addEventListener("change", () => {
            const epId = checkbox.dataset.episodeId;
            const sNum = checkbox.dataset.seasonNum;
            const isChecked = checkbox.checked;

            show.watchedEpisodes = show.watchedEpisodes || {};
            show.watchedEpisodes[epId] = isChecked;

            fetch("api.php?action=toggle-episode", {
              method: "POST",
              headers: { "Content-Type": "application/json" },
              body: JSON.stringify({
                showId: show.id,
                episodeId: parseInt(epId, 10),
                isWatched: isChecked,
              }),
            });

            // Update DOM parent season checkbox state
            const accordion = checkbox.closest(".detail__season-accordion");
            const parentSeasonCheckbox =
              accordion.querySelector(".season-checkbox");
            if (parentSeasonCheckbox) {
              const eps = episodesBySeason[sNum];
              const totalEps = eps.length;
              const watchedEpsCount = eps.filter(
                (ep) => !!show.watchedEpisodes[ep.id],
              ).length;

              if (watchedEpsCount === totalEps) {
                parentSeasonCheckbox.checked = true;
                parentSeasonCheckbox.indeterminate = false;
              } else if (watchedEpsCount === 0) {
                parentSeasonCheckbox.checked = false;
                parentSeasonCheckbox.indeterminate = false;
              } else {
                parentSeasonCheckbox.checked = false;
                parentSeasonCheckbox.indeterminate = true;
              }
            }
          });
        });
      })
      .catch((err) => {
        console.error("Error fetching episodes:", err);
        const container = document.getElementById("detail-seasons");
        if (container) {
          container.innerHTML =
            '<p class="detail__seasons-empty">Could not load episodes.</p>';
        }
      });
  }

  // ─── Download Binge List (Invoice Style) ───────────────────
  function downloadBingeList() {
    const borderLine = "=".repeat(66);
    const dashLine = "-".repeat(66);

    let text = "";
    text += `${borderLine}\n`;
    text += `                       THE.BINGE.LIBRARY\n`;
    text += `                        EXPORTED LIST\n`;
    text += `${borderLine}\n`;

    const now = new Date();
    const formattedDate = now.toLocaleString("en-US", {
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
      hour: "2-digit",
      minute: "2-digit",
      hour12: true,
    });

    text += `Date: ${formattedDate}\n`;
    text += `${dashLine}\n\n`;

    const counts = { want: 0, watching: 0, completed: 0, discontinued: 0 };

    COLUMNS.forEach((col) => {
      const shows = Object.values(library)
        .filter((s) => s.column === col)
        .sort((a, b) => a.addedAt - b.addedAt);

      counts[col] = shows.length;

      text += `[ ${COLUMN_LABELS[col].toUpperCase()} ]\n`;
      text += `${dashLine}\n`;

      if (shows.length === 0) {
        text += `  (No shows in this category)\n`;
      } else {
        shows.forEach((show, index) => {
          const num = String(index + 1).padStart(2, "0");
          const year = show.premiered ? show.premiered.slice(0, 4) : "Unknown";
          const rating = show.rating ? `★ ${show.rating}` : "Unrated";
          const status = show.status ? show.status : "Unknown";
          const network = show.network ? ` | Net: ${show.network}` : "";

          text += `${num}. ${show.name.toUpperCase()}\n`;
          text += `    Premiered: ${year}  |  Rating: ${rating}  |  Status: ${status}${network}\n`;
        });
      }
      text += `\n`;
    });

    const totalCount = Object.values(library).length;

    text += `${borderLine}\n`;
    text += `                            SUMMARY\n`;
    text += `${borderLine}\n`;
    text += `WANT TO WATCH:    ${counts.want}\n`;
    text += `WATCHING:         ${counts.watching}\n`;
    text += `COMPLETED:        ${counts.completed}\n`;
    text += `DISCONTINUED:     ${counts.discontinued}\n`;
    text += `${dashLine}\n`;
    text += `TOTAL SERIES:     ${totalCount}\n`;
    text += `${borderLine}\n`;
    text += `                        MADE BY ALVIN\n`;
    text += `${borderLine}\n`;

    // Trigger download
    const blob = new Blob([text], { type: "text/plain;charset=utf-8" });
    const url = URL.createObjectURL(blob);
    const link = document.createElement("a");
    link.href = url;
    link.download = `binge_library_${now.toISOString().slice(0, 10)}.txt`;
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
    URL.revokeObjectURL(url);
  }

  function closeDetailModal() {
    $detailModal.classList.remove("active");
    document.body.style.overflow = "";
  }

  $detailModal.addEventListener("click", (e) => {
    if (e.target === $detailModal) closeDetailModal();
  });

  // ─── Keyboard Shortcuts ─────────────────────────────────────
  document.addEventListener("keydown", (e) => {
    // '/' to open search
    if (e.key === "/" && !e.ctrlKey && !e.metaKey && !e.altKey) {
      const tag = document.activeElement.tagName.toLowerCase();
      if (tag !== "input" && tag !== "textarea") {
        e.preventDefault();
        openSearchModal();
      }
    }

    // Escape to close modals
    if (e.key === "Escape") {
      if ($detailModal.classList.contains("active")) {
        closeDetailModal();
      } else if ($searchModal.classList.contains("active")) {
        closeSearchModal();
      }
    }
  });

  // ─── Click Outside to Close Dropdowns ───────────────────────
  document.addEventListener("click", (e) => {
    // Global sort dropdown
    const sortBtn = document.getElementById("global-sort-btn");
    const sortMenu = document.getElementById("global-sort-menu");
    if (sortBtn && sortMenu && !sortBtn.contains(e.target)) {
      sortMenu.classList.remove("active");
      sortBtn.setAttribute("aria-expanded", "false");
    }

    // Detail move dropdown
    const moveBtn = document.getElementById("detail-move-btn");
    const moveMenu = document.getElementById("detail-move-menu");
    if (moveBtn && moveMenu && !moveBtn.contains(e.target)) {
      moveMenu.classList.remove("active");
      moveBtn.setAttribute("aria-expanded", "false");
    }
  });

  function initSorts() {
    loadSort();

    const btn = document.getElementById("global-sort-btn");
    const menu = document.getElementById("global-sort-menu");

    if (!btn || !menu) return;

    // Set active option on load
    const activeVal = boardSort || "az";
    const activeItem = menu.querySelector(
      `.column-sort-item[data-value="${activeVal}"]`,
    );
    if (activeItem) {
      activeItem.classList.add("active");
    }

    // Toggle dropdown
    btn.addEventListener("click", (e) => {
      e.stopPropagation();
      menu.classList.toggle("active");
      btn.setAttribute("aria-expanded", menu.classList.contains("active"));
    });

    // Handle item selections
    menu.querySelectorAll(".column-sort-item").forEach((item) => {
      item.addEventListener("click", (e) => {
        e.stopPropagation();
        const val = item.dataset.value;
        boardSort = val;
        saveSort();

        menu
          .querySelectorAll(".column-sort-item")
          .forEach((i) => i.classList.remove("active"));
        item.classList.add("active");

        menu.classList.remove("active");
        btn.setAttribute("aria-expanded", "false");

        renderBoard();
      });
    });
  }

  function loadTrendingShows() {
    const marqueeContainer = document.getElementById("marquee-content");
    if (!marqueeContainer) return;

    fetch("https://api.tvmaze.com/shows")
      .then((res) => res.json())
      .then((shows) => {
        shows.sort((a, b) => (b.weight || 0) - (a.weight || 0));
        const trending = shows.slice(0, 15);
        renderMarquee(trending);
      })
      .catch((err) => {
        console.error("Failed to load trending shows:", err);
        const fallbackShows = [
          {
            id: 82,
            name: "Game of Thrones",
            image: {
              medium:
                "https://static.tvmaze.com/uploads/images/medium_portrait/490/1225501.jpg",
            },
          },
          {
            id: 169,
            name: "Breaking Bad",
            image: {
              medium:
                "https://static.tvmaze.com/uploads/images/medium_portrait/502/1255115.jpg",
            },
          },
          {
            id: 17861,
            name: "Dark",
            image: {
              medium:
                "https://static.tvmaze.com/uploads/images/medium_portrait/403/1009088.jpg",
            },
          },
          {
            id: 305,
            name: "Black Mirror",
            image: {
              medium:
                "https://static.tvmaze.com/uploads/images/medium_portrait/491/1229479.jpg",
            },
          },
          {
            id: 335,
            name: "Sherlock",
            image: {
              medium:
                "https://static.tvmaze.com/uploads/images/medium_portrait/476/1190479.jpg",
            },
          },
          {
            id: 216,
            name: "Rick and Morty",
            image: {
              medium:
                "https://static.tvmaze.com/uploads/images/medium_portrait/518/1296719.jpg",
            },
          },
          {
            id: 2993,
            name: "Stranger Things",
            image: {
              medium:
                "https://static.tvmaze.com/uploads/images/medium_portrait/396/991288.jpg",
            },
          },
        ];
        renderMarquee(fallbackShows);
      });
  }

  function renderMarquee(shows) {
    const marqueeContainer = document.getElementById("marquee-content");
    if (!marqueeContainer) return;

    marqueeContainer.innerHTML = "";

    const list = [...shows, ...shows];

    list.forEach((show) => {
      const imgUrl = show.image ? show.image.medium || show.image.original : "";
      if (!imgUrl) return;

      const card = document.createElement("div");
      card.className = "marquee-show-card";
      card.innerHTML = `
        <img src="${escapeHtml(imgUrl)}" alt="${escapeHtml(show.name)}" class="marquee-show-card__img" loading="lazy" />
        <div class="marquee-show-card__overlay">
          <span class="marquee-show-card__title">${escapeHtml(show.name)}</span>
        </div>
      `;
      marqueeContainer.appendChild(card);
    });
  }

  // ─── Init ───────────────────────────────────────────────────
  function init() {
    initSorts();
    initDragDrop();

    if ($headerDownloadBtn) {
      $headerDownloadBtn.addEventListener("click", downloadBingeList);
    }

    initAuth();
    checkAuthStatus();
    loadTrendingShows();
  }

  // Boot
  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", init);
  } else {
    init();
  }
})();
