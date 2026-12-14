// Keep extension styles local to the confirmation and transient progress strip.
const DJMixUI = (() => {
  const style = document.createElement("style");
  style.textContent = `
dialog.djm-confirm,.djm-progress{box-sizing:border-box;background:linear-gradient(155deg,#20332b,#1d1d1d 24%,#1d1d1d);color:#fff;border:1px solid #ffffff14;box-shadow:0 18px 64px #0009;font-family:inherit}
dialog.djm-confirm{margin:auto;padding:22px;width:min(496px,calc(100vw - 28px));max-height:90vh;border-radius:16px;overflow:auto}
.djm-confirm::backdrop{background:#000b;backdrop-filter:blur(4px)}
.djm-confirm .djm-brand,.djm-progress{display:flex;align-items:center;gap:10px}
.djm-confirm .djm-brand{letter-spacing:.25px;color:#48e782;font-size:14px;font-weight:700}
.djm-confirm .djm-disc,.djm-progress .djm-disc{display:block;flex:none;width:24px;height:24px;border-radius:50%;background:radial-gradient(circle,#171717 8%,#45e783 10% 33%,transparent 35%),repeating-radial-gradient(circle,transparent 0 3px,#ffffff30 3px 4px),conic-gradient(#111,#666,#111,#555,#111);box-shadow:0 0 0 1px #ffffff50}
.djm-confirm h2{font-family:inherit;font-weight:800;font-size:26px;line-height:1.18;margin:18px 0 6px;letter-spacing:-.6px;color:white}
.djm-confirm .djm-name,.djm-progress small{display:block;font-size:14px;color:#c4c4c4;overflow-wrap:anywhere;line-height:1.45}
.djm-confirm label{gap:10px;display:flex;align-items:center;justify-content:space-between;font-size:14px;font-weight:700;margin:16px 0 12px}
.djm-confirm select{max-width:62%;text-overflow:ellipsis;background:#161616;color:white;font:inherit;border:1px solid #696969;padding:8px 12px;border-radius:8px;cursor:pointer;color-scheme:dark}
.djm-confirm table{width:100%;font-size:14px;font-variant-numeric:tabular-nums;border-collapse:collapse}
.djm-confirm :is(th,td){color:#c9c9c9;text-align:right;padding:5px 0}
.djm-confirm :is(th,td):first-child{text-align:left}
.djm-confirm th{font-size:12px;border-bottom:1px solid #ffffff29;padding-bottom:8px}
.djm-confirm td:last-child{color:white;font-weight:700}
.djm-confirm th:last-child{color:#48e782}
.djm-confirm .djm-dna{background:#191919;border:1px solid #ffffff12;border-radius:10px;padding:10px 12px;margin:0 0 12px;font-size:12px;line-height:1.45}
.djm-confirm .djm-dna-top{display:flex;align-items:center;justify-content:space-between;gap:8px;flex-wrap:wrap}
.djm-confirm .djm-dna-pill{background:#214434;color:#7ff5ab;font-weight:700;padding:2px 8px;border-radius:999px}
.djm-confirm .djm-dna-meta{color:#c9c9c9;font-variant-numeric:tabular-nums}
.djm-confirm .djm-dna-vibes{color:#e6e6e6;margin-top:5px}
.djm-confirm .djm-dna-flags{color:#f5c56b;margin-top:3px;font-size:11px}
.djm-confirm .djm-status{display:block;margin-top:8px;font-size:12px;line-height:1.4;color:#bbb}
.djm-confirm details{margin-top:10px;font-size:13px;color:#ddd}
.djm-confirm summary{cursor:pointer;color:#7ff5ab;padding:4px 0}
.djm-confirm .djm-review{max-height:175px;overflow:auto;overscroll-behavior:contain}
.djm-confirm .djm-review div{padding:7px 0;border-top:1px solid #ffffff20;overflow-wrap:anywhere}
.djm-confirm .djm-review small{display:block;color:#c5c5c5;margin-top:3px}
.djm-confirm input[type=number]{width:110px;color:white;background:#131313;padding:6px;border:1px solid #666;border-radius:6px}
.djm-confirm input[type=checkbox]{accent-color:#1ed760}
.djm-filter h2{overflow-wrap:anywhere}
.djm-filter strong{font-size:14px}
.djm-filter .djm-range{display:grid;grid-template-columns:1fr 1fr 1fr;gap:8px;align-items:center;margin:7px 0}
.djm-filter .djm-range input[type=number],.djm-filter input[type=text]{width:100%;box-sizing:border-box;min-width:0;font:inherit;color:#fff;background:#151515;padding:8px 10px;border:1px solid #555;border-radius:8px;color-scheme:dark}
.djm-filter input[type=text]{max-width:62%}
.djm-filter .djm-dna{margin:14px 0 4px;color:#7ff5ab;font-weight:700;font-size:13px}
.djm-filter .djm-pills{max-height:164px}
.djm-filter .djm-vibes{max-height:none}
.djm-filter .djm-pills:empty{display:none}
.djm-filter button:disabled{opacity:.58;cursor:default}
dialog.djm-confirm.djm-tune{width:min(568px,calc(100vw - 28px))}
.djm-confirm .djm-listen,.djm-confirm .djm-nav,.djm-confirm .djm-tabs{display:flex;flex-wrap:wrap;align-items:center;gap:6px}
.djm-confirm .djm-tabs{margin:10px 0 6px}
.djm-confirm .djm-tabs button{background:#262626;color:#d0d0d0;padding:6px 12px;min-height:32px;font-size:12px}
.djm-confirm .djm-tabs button.djm-tab-on{background:#214434;color:#7ff5ab}
.djm-confirm .djm-pills{display:flex;flex-wrap:wrap;gap:5px;max-height:74px;overflow:auto;padding:4px 2px;margin:4px 0 8px;overscroll-behavior:contain}
.djm-confirm .djm-pill{display:inline-flex;align-items:center;gap:5px;background:#222;color:#d4d4d4;border:1px solid #ffffff16;border-radius:999px;padding:4px 10px;min-height:28px;font-size:12px;font-variant-numeric:tabular-nums}
.djm-confirm .djm-pill:hover:not(:disabled){background:#303030}
.djm-confirm .djm-pill.is-cur{border-color:#48e782;background:#1f382b;color:#fff;box-shadow:0 0 0 1px #48e78266}
.djm-confirm .djm-pill .djm-dot{width:7px;height:7px;border-radius:50%;background:#666;flex:none}
.djm-confirm .djm-pill.is-prop .djm-dot{background:#48e782}
.djm-confirm .djm-pill.is-edit .djm-dot{background:#f5c56b}
.djm-confirm .djm-pill.is-saved .djm-dot{background:#1ed760}
.djm-confirm .djm-nav{justify-content:space-between;background:#191919;border:1px solid #ffffff12;border-radius:10px;padding:6px 8px;margin:6px 0}
.djm-confirm .djm-nav button{background:#2c2c2c;color:white;padding:6px 12px;min-height:34px;font-size:13px}
.djm-confirm .djm-nav button:hover:not(:disabled){background:#3d3d3d}
.djm-confirm .djm-nav-mid{display:flex;align-items:center;gap:6px;font-size:12px;color:#cfcfcf;font-variant-numeric:tabular-nums}
.djm-confirm .djm-badge{background:#2b2b2b;color:#d8d8d8;padding:2px 8px;border-radius:999px;font-size:11px;font-weight:700}
.djm-confirm .djm-badge.is-prop{background:#214434;color:#7ff5ab}
.djm-confirm .djm-badge.is-edit{background:#3b3119;color:#f5c56b}
.djm-confirm .djm-badge.is-saved{background:#183a27;color:#48e782}
.djm-confirm .djm-ab{display:grid;grid-template-columns:1fr 1fr;gap:8px;margin:10px 0}
.djm-confirm .djm-ab-col{background:#171717;border:1px solid #ffffff16;border-radius:10px;padding:10px 12px;font-size:12px;line-height:1.45;cursor:pointer;transition:border-color .15s,background .15s}
.djm-confirm .djm-ab-col:hover{background:#1f1f1f}
.djm-confirm .djm-ab-col.is-edit-card{border-color:#48e78244;background:#16241d}
.djm-confirm .djm-ab-col.is-custom-card{border-color:#f5c56b55;background:#242016}
.djm-confirm .djm-ab-col.is-playing-auto{border-color:#7cb7ff;box-shadow:0 0 0 1px #7cb7ff88;background:#16202e}
.djm-confirm .djm-ab-col.is-playing-edit{border-color:#1ed760;box-shadow:0 0 0 1px #1ed76099;background:#173123}
.djm-confirm .djm-ab-top{display:flex;align-items:center;justify-content:space-between;gap:6px;margin-bottom:4px;font-weight:700;font-size:11px;letter-spacing:.3px;text-transform:uppercase;color:#bdbdbd}
.djm-confirm .djm-ab-col.is-edit-card .djm-ab-top{color:#7ff5ab}
.djm-confirm .djm-ab-col.is-custom-card .djm-ab-top{color:#f5c56b}
.djm-confirm .djm-live{display:inline-flex;align-items:center;gap:4px;padding:1px 7px;border-radius:999px;font-size:10px;font-weight:800;background:#1ed760;color:#051309}
.djm-confirm .djm-live.is-auto{background:#7cb7ff;color:#061324}
.djm-confirm .djm-ab-main{font-size:13px;font-weight:700;color:#fff;font-variant-numeric:tabular-nums}
.djm-confirm .djm-ab-sub{font-size:11px;color:#b8b8b8;font-variant-numeric:tabular-nums;margin-top:2px}
.djm-confirm .djm-grid3{display:grid;grid-template-columns:repeat(3,1fr);gap:8px;margin:8px 0}
.djm-confirm .djm-grid3 label{flex-direction:column;align-items:stretch;gap:4px;margin:0;font-size:12px;font-weight:600;color:#c9c9c9}
.djm-confirm .djm-grid3 input[type=number]{width:100%;box-sizing:border-box}
.djm-confirm .djm-listen{margin-top:8px}
.djm-confirm .djm-listen button{background:#333;color:white;padding:8px 14px;min-height:38px;font-size:13px}
.djm-confirm .djm-listen button:hover:not(:disabled){background:#444}
.djm-confirm .djm-listen button.djm-btn-accent{background:#214434;color:#7ff5ab}
.djm-confirm .djm-listen button.djm-btn-accent:hover:not(:disabled){background:#295742}
.djm-confirm .djm-listen button.is-playing-edit{background:#1ed760;color:#051309;box-shadow:0 0 0 2px #1ed76055}
.djm-confirm .djm-listen button.is-playing-auto{background:#7cb7ff;color:#061324;box-shadow:0 0 0 2px #7cb7ff55}
.djm-confirm .djm-listen button.djm-btn-save1{background:#1ed760;color:#051309;margin-left:auto}
.djm-confirm .djm-listen button.djm-btn-save1:hover:not(:disabled){background:#3be477}
.djm-confirm .djm-warn-row{display:flex;align-items:center;justify-content:space-between;gap:8px;flex-wrap:wrap;margin:8px 0}
.djm-confirm .djm-warn-row p{margin:0;flex:1;font-size:13px}
.djm-confirm .djm-warn-row button{background:#3b3119;color:#f5c56b;padding:5px 10px;min-height:30px;font-size:12px}
.djm-confirm button:disabled{opacity:.45;cursor:not-allowed}
.djm-confirm ol{padding:4px 14px;margin:12px 0 0;background:#191919;border-radius:10px;list-style:none}
.djm-confirm li{display:flex;align-items:center;gap:12px;padding:10px 0;font-size:14px;line-height:1.4}
.djm-confirm li+li{border-top:1px solid #ffffff12}
.djm-confirm li span{flex:1;min-width:0}
.djm-confirm li strong,.djm-confirm li small{display:block;text-overflow:ellipsis;white-space:nowrap;overflow:hidden}
.djm-confirm li small,.djm-confirm li>i{color:#bcbcbc;font-size:12px;font-style:normal;font-variant-numeric:tabular-nums}
.djm-confirm li b{background:#214434;color:#7ff5ab;padding:2px 6px;font-size:12px;border-radius:4px}
.djm-confirm p{font-size:14px;line-height:1.5;margin:14px 0 16px;color:#ccc}
.djm-confirm footer{position:sticky;bottom:0;background:#1d1d1d;box-shadow:0 12px 0 12px #1d1d1d;display:flex;align-items:center;justify-content:flex-end;flex-wrap:wrap;gap:8px}
.djm-confirm button{cursor:pointer;font-family:inherit;font-size:14px;font-weight:700;border:0;background:transparent;color:white;border-radius:30px;padding:12px 20px;min-height:44px}
.djm-confirm footer button:last-child{color:#051309;background:#1ed760}
.djm-confirm button:hover:not(:disabled){background:#383838}
.djm-confirm footer button:last-child:hover:not(:disabled){background:#3be477}
.djm-confirm button:focus-visible{outline:2px solid white;outline-offset:3px}
.djm-stack{position:fixed;z-index:99999;bottom:110px;left:50%;transform:translateX(-50%);width:min(340px,90vw);pointer-events:none}
.djm-progress{gap:16px;margin-top:8px;border-radius:12px;padding:15px 20px;font-size:14px}
.djm-progress .djm-disc{width:32px;height:32px}
@media(max-width:420px),(max-height:550px){
  dialog.djm-confirm{padding:18px}
  .djm-confirm h2{margin-top:12px;font-size:21px}
  .djm-confirm table{font-size:12px}
  .djm-confirm ol{margin-top:10px;padding:2px 10px}
  .djm-confirm li{gap:8px;padding:8px 0}
  .djm-confirm p{margin:14px 0 16px}
  .djm-confirm button{padding:9px 11px}
  .djm-confirm footer{gap:4px}
  .djm-confirm select{font-size:13px;padding:8px}
  .djm-confirm .djm-name{font-size:13px}
}
@media(max-height:930px){
  dialog.djm-confirm{padding:18px 22px}
  .djm-confirm h2{margin-top:10px;font-size:23px}
  .djm-confirm li{padding:6px 0}
  .djm-confirm label{margin:10px 0}
  .djm-confirm :is(th,td){padding:3px 0}
  .djm-confirm p{margin:10px 0;font-size:13px}
}
@media(max-height:760px){
  .djm-confirm ol{display:flex;gap:8px;padding:10px}
  .djm-confirm li{flex:1;min-width:0;padding:0}
  .djm-confirm li+li{border:0}
  .djm-confirm li i,.djm-confirm li b,.djm-confirm li small{display:none}
  .djm-confirm li strong{font-size:12px}
  .djm-confirm p{margin:10px 0;font-size:13px}
  .djm-confirm label{margin:8px 0}
}
@media(prefers-reduced-motion:no-preference){.djm-progress .djm-disc{animation:djm-spin 2s linear infinite}}
@keyframes djm-spin{to{transform:rotate(360deg)}}
`;
  document.head.append(style);

  function element(tag, text, className) {
    const node = document.createElement(tag);
    if (className) node.className = className;
    if (text) node.textContent = text;
    return node;
  }

  const stack = element("div", "", "djm-stack");
  const active = new Map();
  function progress(uri, title, detail) {
    if (!active.has(uri)) {
      const row = element("div", "", "djm-progress");
      row.setAttribute("role", "status");
      const text = element("div");
      const heading = element("strong"), sub = element("small");
      text.append(heading, sub);
      row.append(element("i", "", "djm-disc"), text);
      stack.append(row);
      if (!active.size) document.body.append(stack);
      active.set(uri, { row, heading, sub });
    }
    const { heading, sub } = active.get(uri);
    heading.textContent = title;
    sub.textContent = detail;
  }

  function clear(uri) {
    active.get(uri)?.row.remove();
    active.delete(uri);
    if (!active.size) stack.remove();
  }

  const presets = {
    auto: "Automatic", journey: "Journey", warmup: "Warm-up",
    peak: "Peak time", cooldown: "Cool-down", chill: "Chill",
  };

  function comparison(before, after) {
    const table = element("table");
    table.setAttribute("aria-label", "Mix comparison");
    const pct = (x) => Math.round(x * 100) + "%";
    const metrics = [
      ["Energy arc fit", r => r.arcFit == null ? "—" : r.arcFit + "/100"],
      ["Transition estimate", (r) => r.fluidityScore != null ? r.fluidityScore + "/100" : "—"],
      ["Basic Camelot matches", (r) => r.keyPairs ? pct(r.basicPairs / r.keyPairs) : "—"],
      ["Tempo jumps > 6% (folded)", (r) => r.bpmPairs ? r.badBpmJumps + " / " + r.bpmPairs : "—"],
      ["Avg. energy change", (r) => r.meanEnergyStep == null ? "—" : pct(r.meanEnergyStep)],
      ["Artist repeats", (r) => r.artistPairs ? String(r.artistPingPongs) : "—"],
    ];
    const head = element("tr");
    for (const text of ["Transitions", "Before", "After"]) head.append(element("th", text));
    table.append(head);
    for (const [name, format] of metrics) {
      const row = element("tr");
      row.append(element("td", name), element("td", format(before)), element("td", format(after)));
      table.append(row);
    }
    return table;
  }

  function cueText(cue) {
    const style = cue.preset === "Slam" ? "Quick cut" : cue.preset === "Smooth Crossfade" ? "Short fade" : cue.preset;
    return cue.bars ? style + " · " + cue.bars + " bars" : "Cut without overlap";
  }

  function manualReview(cues) {
    const details = element("details");
    details.append(element("summary", "Review by ear · " + cues.length + (cues.length === 1 ? " transition" : " transitions")));
    const rows = element("div", "", "djm-review");
    rows.setAttribute("tabindex", "0");
    details.append(rows);
    details.ontoggle = () => {
      if (!details.open || rows.children.length) return;
      for (const cue of cues) {
        const row = element("div", "#" + cue.index + " " + cue.from + " → " + cue.to);
        row.append(element("small", cueText(cue) + " · " + cue.reason));
        rows.append(row);
      }
    };
    return details;
  }

  function opening(tracks, cues = []) {
    const list = element("ol");
    list.setAttribute("aria-label", "First tracks in the mix");
    tracks.forEach((track, i) => {
      const row = element("li"), info = element("span");
      const position = track.position ?? i + 1;
      const cue = i > 0 ? cues.find(c => c.index === position - 1) : null;
      const sub = (track.artists || []).join(", ") + (cue ? ` · ${cueText(cue)}` : "");
      info.append(element("strong", track.title || "Untitled"), element("small", sub));
      row.append(element("i", String(position)), info);
      if (track.bpm) row.append(element("i", Math.round(track.bpm) + " BPM"));
      if (track.cam) row.append(element("b", DJMixCore.camStr(track.cam)));
      list.append(row);
    });
    return list;
  }

  function confirm(name, action, count, review, offerBalanced = false) {
    const dialog = element("dialog", "", "djm-confirm");
    dialog.setAttribute("aria-label", action);
    const brand = element("div", "", "djm-brand");
    brand.append(element("i", "", "djm-disc"), element("span", "DJ Mix"));
    dialog.append(brand, element("h2", action + "?"),
      element("div", `${name} · ${count} ${review ? "tracks" : "items"}`, "djm-name"));

    dialog.append(element("p", action.startsWith("Create ") ? "Your original playlist stays unchanged." :
      "This changes the order for everyone. Avoid edits until the update finishes."));
    const actions = element("footer");
    const label = review ? (review.existing ? "Apply mix" : "Create copy") :
      action.startsWith("Create ") ? "Create playlist" : action.startsWith("Restore ") ? "Restore order" : action;
    const cancel = element("button", "Cancel"), accept = element("button", label);
    let current = review?.first;
    let closed = false;
    if (review) {
      const field = element("label", "Energy arc");
      const select = element("select");
      for (const key of DJMixCore.ARC_PRESETS) {
        const option = element("option", presets[key]);
        option.value = key;
        select.append(option);
      }
      select.value = current.preset;
      field.append(select);
      const vibeField = element("label", "Group by vibe");
      const vibeBox = document.createElement("input");
      vibeBox.type = "checkbox";
      vibeBox.checked = !!current.groupByVibe;
      vibeBox.style.cssText = "width:18px;height:18px;accent-color:#1ed760;cursor:pointer";
      vibeField.append(vibeBox);
      const preview = element("div");
      const status = element("small", "", "djm-status");
      status.setAttribute("role", "status");
      function dnaCard(dna, activePreset) {
        if (!dna || !dna.hasData) return null;
        const box = element("div", "", "djm-dna");
        const top = element("div", "", "djm-dna-top");
        const recommended = dna.recommendedPreset === "journey" && count > 60 ? "Cycles" : presets[dna.recommendedPreset];
        const arcTag = activePreset === "auto" ? `Auto → ${recommended || "Journey"}` : (presets[activePreset] || activePreset);
        top.append(element("span", `${dna.mixProfileLabel} · ${arcTag}`, "djm-dna-pill"));
        const bpmStr = dna.medianBpm ? `${Math.round(dna.medianBpm)} BPM${dna.bpmIqr ? ` (IQR ${Math.round(dna.bpmIqr)})` : ""}` : "";
        top.append(element("span", [bpmStr, dna.mood].filter(Boolean).join(" · "), "djm-dna-meta"));
        box.append(top);
        if (dna.topVibes?.length) {
          const vibes = dna.topVibes.map((v) => `${v.label} ${Math.round(v.share * 100)}%`).join(" · ");
          box.append(element("div", vibes, "djm-dna-vibes"));
        }
        if (dna.flags?.length) {
          box.append(element("div", dna.flags.join(" · "), "djm-dna-flags"));
        }
        return box;
      }
      function render() {
        const card = dnaCard(review.dna, current.preset);
        const nodes = [comparison(current.before || review.before, current.report), opening(current.opening, current.cues)];
        if (card) nodes.unshift(card);
        const manual = (current.cues || []).filter(c => c.manual);
        if (manual.length) nodes.push(manualReview(manual));
        preview.replaceChildren(...nodes);
        const c = current.report.coverage;
        status.textContent = (c ? `Tempo + key on ${c.measuredPairs}/${c.pairs} transitions · Both cues on ${c.cuePairs}/${c.pairs}. Vocals ${c.vocal}/${c.total} · Mixability ${c.mixability}/${c.total}. ` : "") +
          "Estimates for music only. Spotify controls playback.";
      }
      render();
      const recalc = async () => {
        if (select.disabled || closed) return;
        select.disabled = vibeBox.disabled = accept.disabled = true;
        status.textContent = "Updating preview…";
        accept.textContent = "Calculating…";
        try {
          const next = await review.calculate(select.value, vibeBox.checked);
          if (closed) return;
          current = next;
          render();
        } catch {
          if (closed) return;
          select.value = current.preset;
          vibeBox.checked = !!current.groupByVibe;
          status.textContent = "Could not update. Showing the previous mix.";
        } finally {
          if (!closed) {
            select.disabled = vibeBox.disabled = accept.disabled = false;
            accept.textContent = label;
          }
        }
      };
      select.onchange = recalc;
      vibeBox.onchange = recalc;
      dialog.append(field, vibeField, preview, status);
    }
    cancel.onclick = () => dialog.close();
    accept.onclick = () => { if (!accept.disabled) dialog.close("apply"); };
    actions.append(cancel);
    if (offerBalanced) {
      dialog.append(element("p", "Try Balanced to search again with broader matches. You can review the count before saving."));
      const retry = element("button", "Try Balanced");
      retry.onclick = () => dialog.close("balanced");
      actions.append(retry);
    }
    actions.append(accept);
    dialog.append(actions);
    document.body.append(dialog);
    return new Promise((resolve) => {
      dialog.onclose = () => {
        closed = true;
        dialog.remove();
        if (offerBalanced && dialog.returnValue === "balanced") return resolve("balanced");
        resolve(dialog.returnValue === "apply" && (current ?? true));
      };
      dialog.showModal();
    });
  }

  function filterModal(snapshot, tracks, tagGenres) {
    const dialog = element("dialog", "", "djm-confirm djm-filter");
    dialog.setAttribute("aria-label", "Filter playlist");
    const brand = element("div", "", "djm-brand");
    brand.append(element("i", "", "djm-disc"), element("span", "DJ Mix · Filter playlist"));
    const controls = element("div"), summary = element("div", "", "djm-dna");
    summary.setAttribute("aria-live", "polite");
    const preview = element("div"), note = element("p"), footer = element("footer");
    const back = element("button", "Cancel"), next = element("button", "Review");
    footer.append(back, next);
    dialog.append(brand, element("h2", snapshot.name), controls, summary, preview, note, footer);
    let classified = DJMixFilter.classify(tracks, DJMixCore);
    let closed = false, loading = false, review = null, result = null;
    const vibes = new Set(), genres = new Set();
    const vibeList = element("div", "", "djm-pills djm-vibes"), genreList = element("div", "", "djm-pills");
    const tags = element("button", "Load artist genres", "djm-pill");
    function choices(list, selected, values, names = {}) {
      const counts = new Map();
      for (const v of values) if (v) counts.set(v, (counts.get(v) || 0) + 1);
      for (const [id, n] of [...counts].sort((a,b) => b[1] - a[1])) {
        const btn = element("button", (names[id] || id) + " · " + n, "djm-pill");
        btn.setAttribute("aria-pressed", "false");
        btn.onclick = () => {
          if (selected.has(id)) selected.delete(id);
          else selected.add(id);
          btn.setAttribute("aria-pressed", String(selected.has(id)));
          btn.className = "djm-pill" + (selected.has(id) ? " is-cur" : "");
          update();
        };
        list.append(btn);
      }
      return counts.size;
    }
    const labels = Object.fromEntries(DJMixCore.VIBE_ARCHETYPES.map(v => [v.id, v.label]));
    controls.append(element("p", "Keep any selected vibe and any selected genre within your ranges."),
      element("strong", "Estimated vibe"), vibeList, tags, genreList);
    if (!choices(vibeList, vibes, classified.map(t => t.vibe), labels))
      vibeList.append(element("small", "Not enough audio data", "djm-status"));
    tags.onclick = async () => {
      loading = tags.disabled = true;
      update();
      try {
        const tagged = await tagGenres(tracks, (n, total) => {
          tags.textContent = "Reading artists · " + n + " / " + total;
        }, () => closed);
        if (closed) return;
        classified = DJMixFilter.classify(tagged, DJMixCore);
        tags.textContent = choices(genreList, genres, classified.flatMap(t => t.genres))
          ? "Artist genres" : "No artist genres available";
      } catch {
        tags.textContent = "Genres unavailable · Retry";
        tags.disabled = false;
      } finally {
        loading = false;
        if (!closed) update();
      }
    };
    const fields = [];
    for (const [key, label, scale] of [["Bpm","BPM",1], ["Energy","Energy %",100], ["Year","Year",1]]) {
      const row = element("div", "", "djm-range");
      row.append(element("strong", label));
      for (const bound of ["min","max"]) {
        const input = element("input");
        input.type = "number";
        input.step = key === "Bpm" ? "any" : "1";
        input.placeholder = bound;
        input.setAttribute("aria-label", label + " " + bound);
        input.oninput = () => update();
        row.append(input);
        fields.push({input, key: bound + key, scale});
      }
      controls.append(row);
    }
    const target = element("select"), targetRow = element("label", "Destination");
    for (const [value, text] of [["copy","New playlist"],["existing","Current playlist"]]) {
      const option = element("option", text);
      option.value = value;
      option.disabled = value === "existing" && !snapshot.canEdit;
      target.append(option);
    }
    target.onchange = () => update();
    targetRow.append(target);
    const name = element("input"), nameRow = element("label", "Name");
    name.type = "text";
    name.maxLength = 100;
    name.value = (snapshot.name + " · Filtered").slice(0,100);
    name.oninput = () => update();
    nameRow.append(name);
    controls.append(targetRow, nameRow);
    const tracksByUid = new Set(tracks.map(t => t.uid));
    const other = snapshot.items.filter(t => !tracksByUid.has(t.uid));
    function update() {
      const existing = target.value === "existing";
      nameRow.style.display = existing ? "none" : "";
      const rules = { vibes: [...vibes], genres: [...genres] };
      next.disabled = true;
      note.textContent = existing ? "Unclassified entries stay in place. Review removals before saving."
        : "Only matches are copied. The copy gets new dates and attribution.";
      try {
        for (const {input, key, scale} of fields) {
          if (input.validity?.badInput || input.validity?.stepMismatch) throw Error("Check your ranges");
          if (input.value) rules[key] = Number(input.value) / scale;
        }
        const {keep, remove, unknown} = DJMixFilter.evaluate(classified, rules);
        const matches = keep.length - unknown.length;
        summary.textContent = matches + " matches · " + remove.length + " outside · " +
          (unknown.length + other.length) + " unclassified";
        next.disabled = loading || !matches || (existing ? !remove.length || !snapshot.canEdit : !name.value.trim()) ||
          (!vibes.size && !genres.size && Object.keys(rules).length === 2);
        return { existing, name: name.value.trim(), classified, rules, keep, remove, unknown };
      } catch (e) { summary.textContent = e.message; }
    }
    function showGroup(label, rows, open) {
      if (!rows.length) return;
      const group = element("details"), list = element("div", "", "djm-review");
      group.open = open;
      group.append(element("summary", label + " · " + rows.length), list);
      for (const t of rows) {
        const row = element("div", t.title || t.name || t.uri);
        row.append(element("small", [t.artists?.map(a => a.name || a).join(", "), labels[t.vibe],
          t.genres?.join(", "), t.bpm && Math.round(t.bpm) + " BPM",
          t.energy != null && Math.round(t.energy * 100) + "% energy", t.year].filter(Boolean).join(" · ")));
        list.append(row);
      }
      preview.append(group);
    }
    back.onclick = () => {
      if (!review) return dialog.close();
      review = null;
      preview.replaceChildren();
      controls.hidden = false;
      back.textContent = "Cancel";
      next.textContent = "Review";
      next.style.background = "";
      update();
    };
    next.onclick = event => {
      if (next.disabled || event?.detail > 1) return;
      if (review) { result = review; return dialog.close(); }
      const state = update();
      if (!state || next.disabled) return;
      review = state;
      controls.hidden = true;
      const { existing, keep, remove, unknown } = state;
      const uncertain = new Set(unknown.map(t => t.uid));
      const matches = keep.filter(t => !uncertain.has(t.uid));
      if (existing) showGroup("Remove", remove, true);
      showGroup(existing ? "Keep" : "Copy", matches, !existing);
      showGroup(existing ? "Keep unclassified" : "Skip unclassified", unknown.concat(other), false);
      note.textContent = existing
        ? "This removes tracks for everyone. DJ Mix cannot undo removals. Remaining entries keep their dates and contributors."
        : "Create “" + state.name + "” with new dates and attribution. The original stays untouched.";
      back.textContent = "Back";
      next.textContent = existing ? "Remove " + remove.length : "Create copy";
      next.style.background = existing ? "#ff948e" : "";
      dialog.scrollTop = 0;
      back.focus?.();
    };
    update();
    document.body.append(dialog);
    return new Promise(resolve => {
      dialog.onclose = () => { closed = true; dialog.remove(); resolve(result); };
      dialog.showModal();
    });
  }

  function crawlerModal(initialSeeds, { defaultName = "", onClearSeeds } = {}) {
    const dialog = element("dialog", "", "djm-confirm");
    dialog.setAttribute("aria-label", "DJ Mix Seed Crawler");
    const brand = element("div", "", "djm-brand");
    brand.append(element("i", "", "djm-disc"), element("span", "DJ Mix · Seed Crawler"));
    dialog.append(brand, element("h2", "Build playlist from seeds"));

    let seeds = [...initialSeeds];
    const seedWrap = element("div");
    seedWrap.style.cssText = "display:flex;flex-wrap:wrap;gap:6px;margin:10px 0 14px";
    const typeTag = { track: "Track", artist: "Artist", playlist: "Playlist" };

    const actions = element("footer");
    const clearBtn = element("button", "Clear tray");
    const cancel = element("button", "Cancel");
    const accept = element("button", "Start crawl");

    const renderSeeds = () => {
      seedWrap.replaceChildren();
      if (!seeds.length) {
        seedWrap.append(element("small", "No seeds selected. Right-click any track, artist, or playlist to add seeds.", "djm-status"));
        accept.disabled = true;
        return;
      }
      accept.disabled = false;
      seeds.forEach((s, idx) => {
        const chip = element("span");
        chip.style.cssText = "display:inline-flex;align-items:center;gap:6px;background:#191919;border:1px solid #ffffff22;border-radius:999px;padding:4px 10px;font-size:12px;color:#eee;max-width:100%";
        const badge = element("b", typeTag[s.type] || s.type);
        badge.style.cssText = "color:#7ff5ab;font-size:10px;text-transform:uppercase;letter-spacing:.4px";
        const label = element("span", s.name || s.uri.split(":").pop());
        label.style.cssText = "overflow:hidden;text-overflow:ellipsis;white-space:nowrap;max-width:180px";
        const rm = element("button", "×");
        rm.type = "button";
        rm.setAttribute("aria-label", "Remove " + (s.name || s.uri));
        rm.style.cssText = "min-height:0;padding:0 4px;font-size:15px;color:#aaa;background:transparent;border:0;cursor:pointer";
        rm.onclick = () => { seeds.splice(idx, 1); renderSeeds(); };
        chip.append(badge, label, rm);
        seedWrap.append(chip);
      });
    };

    const nameRow = element("label", "Playlist name");
    const nameInput = document.createElement("input");
    nameInput.type = "text";
    nameInput.value = defaultName || `DJ Crawl — ${seeds[0]?.name || "Custom Mix"}`;
    nameInput.style.cssText = "background:#161616;color:white;font:inherit;border:1px solid #696969;padding:8px 10px;border-radius:8px;width:58%;font-weight:400";
    nameRow.append(nameInput);

    const makeSelectRow = (labelText, options, value) => {
      const row = element("label", labelText);
      const sel = element("select");
      for (const [val, txt] of options) {
        const opt = element("option", txt);
        opt.value = String(val);
        sel.append(opt);
      }
      sel.value = String(value);
      row.append(sel);
      return { row, sel };
    };

    const roundsCtl = makeSelectRow("Initial rounds", [[1, "1 round (fast)"], [2, "2 rounds"], [3, "3 rounds"], [4, "4 rounds (deep)"]], 3);
    const sizeCtl = makeSelectRow("Target tracks", [[30, "30 tracks"], [50, "50 tracks"], [75, "75 tracks"], [100, "100 tracks"], [150, "150 tracks"]], 50);
    const modeCtl = makeSelectRow("Discovery mode", [
      ["tight", "Tight"],
      ["balanced", "Balanced"],
      ["deep", "Deep Cuts"],
    ], "balanced");

    const checkRow = (labelText, checked) => {
      const row = element("label", labelText);
      const box = document.createElement("input");
      box.type = "checkbox";
      box.checked = checked;
      box.style.cssText = "width:18px;height:18px;accent-color:#1ed760;cursor:pointer";
      row.append(box);
      return { row, box };
    };
    const incSeedsCtl = checkRow("Include seed tracks", true);
    const autoMixCtl = checkRow("Order with DJ Mix", true);

    const note = element("p", "If needed, DJ Mix searches up to two extra rounds, then allows more repeats by artist. Tight requires matching audio. Review any shortfall before saving.");

    clearBtn.onclick = () => { seeds = []; onClearSeeds?.(); renderSeeds(); };
    cancel.onclick = () => dialog.close();
    accept.onclick = () => { if (!accept.disabled) dialog.close("crawl"); };
    actions.append(clearBtn, cancel, accept);

    dialog.append(seedWrap, nameRow, roundsCtl.row, sizeCtl.row, modeCtl.row, incSeedsCtl.row, autoMixCtl.row, note, actions);
    renderSeeds();
    document.body.append(dialog);
    return new Promise((resolve) => {
      dialog.onclose = () => {
        dialog.remove();
        if (dialog.returnValue !== "crawl" || !seeds.length) return resolve(null);
        resolve({
          seeds,
          name: nameInput.value.trim() || `DJ Crawl — ${seeds[0]?.name || "Custom Mix"}`,
          rounds: Number(roundsCtl.sel.value),
          targetSize: Number(sizeCtl.sel.value),
          mode: modeCtl.sel.value,
          includeSeeds: incSeedsCtl.box.checked,
          autoMix: autoMixCtl.box.checked,
        });
      };
      dialog.showModal();
    });
  }

  function scanStatus() {
    const box=element("dialog","","djm-confirm");
    const status=element("p"), cancel=element("button","Cancel scan");
    let cancelled=false;
    cancel.onclick=()=>box.close();
    box.onclose=()=>{cancelled=true;};
    box.append(element("h2","Checking transitions"),status,cancel);
    document.body.append(box);
    box.showModal();
    return {
      update:(i,n,count)=>{status.textContent=`Pair ${i} / ${n} · ${count} editable · No changes yet`;},
      cancelled:()=>cancelled || box.open===false,
      close:()=>{box.close();box.remove();},
    };
  }

  function tune(rows,stats,api,uri,onSave) {
    const T=DJMixTransitions;
    const box=element("dialog","","djm-confirm djm-tune");
    const pair=element("select"), style=element("select"), fields=element("div","","djm-grid3");
    const label=(text,control)=>{const el=element("label",text);el.append(control);return el;};
    const marked=element("input"), selectAll=element("input"), autoPlay=element("input");
    marked.type=selectAll.type=autoPlay.type="checkbox";
    const tabProp=element("button","Proposed & edited"), tabAll=element("button","All pairs");
    const tabs=element("div","","djm-tabs");
    tabs.append(tabProp,tabAll);
    const pills=element("div","","djm-pills");
    const prevBtn=element("button","← Prev"), nextBtn=element("button","Next →");
    const counter=element("span",""), badge=element("span","","djm-badge");
    const navMid=element("div","","djm-nav-mid");
    navMid.append(counter,badge);
    const nav=element("div","","djm-nav");
    nav.append(prevBtn,navMid,nextBtn);

    const abWrap=element("div","","djm-ab");
    const abAuto=element("div","","djm-ab-col"), abEdit=element("div","","djm-ab-col");
    abWrap.append(abAuto,abEdit);

    const notice=element("p"), jumpWarn=element("button","Jump to conflict");
    jumpWarn.style.display="none";
    const warnRow=element("div","","djm-warn-row");
    warnRow.append(notice,jumpWarn);
    const title=element("strong"), status=element("small","","djm-status");
    const preview=element("button","▶ Hear Edit","djm-btn-accent"), original=element("button","▶ Hear Auto"), stop=element("button","■ Stop");
    const reset=element("button","Reset"), saveOne=element("button","Save this edit","djm-btn-save1");
    const footer=element("footer"),cancel=element("button","Close"),save=element("button","Save");
    const input=()=>{const el=element("input");el.type="number";el.step="0.001";return el;};
    const startA=input(),startB=input(),duration=input();
    fields.append(label("Exit (s)",startA), label("Enter (s)",startB),label("Overlap (s)",duration));
    const actions=element("div","","djm-listen");
    actions.append(preview,original,stop,reset,saveOne);
    footer.append(cancel,save);
    const selectAllLabel=label("Select all proposed",selectAll);
    box.append(element("div","DJ MIX  /  TRANSITIONS","djm-brand"),element("h2","Tune transitions by ear"),
      element("small",`${rows.length} Auto · ${stats.custom} custom kept · ${stats.unavailable} unavailable · ${stats.missing} without synced timing`,"djm-status"),
      tabs,pills,nav,title,abWrap,actions,status,warnRow,
      label("Track pair",pair),label("Spotify style",style),fields,
      label("Auto-play edit when stepping",autoPlay),
      label("Include in Save All",marked),selectAllLabel,
      element("small","Click Auto/Edit card to A/B listen · ←/→ step · Space edit · A auto · Saves change playlist for everyone.","djm-status"),footer);

    let filterMode=rows.some(r=>r.suggested || r.selected)?"proposed":"all";
    let visibleIdx=[];
    let curRowIdx=Math.max(0,rows.findIndex(r=>r.suggested || r.selected));
    let row=rows[curRowIdx], bases=[], active=false, playingMode=null, pending=false, saving=false, closed=false;
    const isEdited=r=>!!r.suggested || r.transition!==r.base;
    const isCustomTweak=r=>r.transition!==r.base && (!r.suggested || r.transition!==r.suggested);
    const editableRows=()=>rows.filter(r=>!r.saved && r.transition && isEdited(r));
    const fmtTime=ms=>{if(!Number.isFinite(ms)) return "--"; const s=Math.max(0,ms)/1000; const m=Math.floor(s/60); return `${m}:${(s%60).toFixed(1).padStart(4,"0")}`;};
    const styleNameOf=t=>stats.styles.find(s=>s.id===t?.preset?.id)?.name ?? (t?.preset?.id!=null?`Preset ${t.preset.id}`:"Auto");
    const describeSide=(t,linesA,linesB)=>{
      if(!t?.overlap) return {main:"Invalid timing",sub:"Exceeds track or Spotify limits"};
      const o=t.overlap;
      const bars=o.isBeatmatched && o.durationBars>0 ? `${o.durationBars}b · ` : "Free · ";
      const clash=T.clashMs(o,linesA,linesB);
      const clashTxt=clash==null?"no lyrics":`${(clash/1000).toFixed(1)}s clash`;
      return {
        main:`${styleNameOf(t)} · ${bars}${(o.durationMs/1000).toFixed(1)}s`,
        sub:`${fmtTime(o.startAMs)} → ${fmtTime(o.startBMs)} · ${clashTxt}`
      };
    };

    function rebuildVisible() {
      const propList=rows.map((r,i)=>i).filter(i=>isEdited(rows[i]) || rows[i].selected || rows[i].saved);
      tabProp.textContent=`Proposed & edited (${propList.length})`;
      tabAll.textContent=`All pairs (${rows.length})`;
      tabProp.className=filterMode==="proposed"?"djm-tab-on":"";
      tabAll.className=filterMode==="all"?"djm-tab-on":"";
      visibleIdx=(filterMode==="proposed" && propList.length)?propList:rows.map((_,i)=>i);
      if (!visibleIdx.includes(curRowIdx)) curRowIdx=visibleIdx[0] ?? 0;
      pair.replaceChildren();
      pills.replaceChildren();
      const showPills=visibleIdx.length<=60;
      pills.style.display=showPills?"":"none";
      for (const idx of visibleIdx) {
        const r=rows[idx];
        const tag=r.saved?"✔ ":r.selected?"✓ ":r.suggested?"★ ":"";
        const opt=element("option",`${tag}#${r.index+1} · ${r.a.name} → ${r.b.name}`);
        opt.value=String(idx);
        pair.append(opt);
        if (showPills) {
          const p=element("button","","djm-pill");
          p.type="button";
          p.dataset.idx=String(idx);
          p.title=`#${r.index+1} · ${r.a.name} → ${r.b.name}`;
          p.append(element("span","","djm-dot"),element("span",`#${r.index+1}${r.saved?" ✓":""}`));
          p.onclick=()=>jumpTo(idx, autoPlay.checked);
          pills.append(p);
        }
      }
      pair.value=String(curRowIdx);
    }

    function refresh() {
      const busy=pending || saving;
      const selected=rows.filter(r=>r.selected && !r.saved);
      const validSelected=selected.filter(r=>!!r.transition);
      const collision=T.collision(validSelected);
      const editable=editableRows();
      const pos=visibleIdx.indexOf(curRowIdx);
      counter.textContent=visibleIdx.length?`${pos+1} / ${visibleIdx.length}`:"0 / 0";
      prevBtn.disabled=busy || pos<=0;
      nextBtn.disabled=busy || pos<0 || pos>=visibleIdx.length-1;

      const editedNow=isEdited(row);
      const customNow=isCustomTweak(row);
      if (row.saved) { badge.textContent="Saved ✓"; badge.className="djm-badge is-saved"; }
      else if (customNow) { badge.textContent="Custom edit"; badge.className="djm-badge is-edit"; }
      else if (row.suggested) { badge.textContent="Proposed edit"; badge.className="djm-badge is-prop"; }
      else { badge.textContent="Auto (unchanged)"; badge.className="djm-badge"; }

      // Update Auto vs Edit visual A/B comparison cards
      const autoInfo=describeSide(row.current,row.linesA,row.linesB);
      const editInfo=describeSide(row.transition,row.linesA,row.linesB);
      abAuto.className="djm-ab-col"+(playingMode==="auto"?" is-playing-auto":"");
      abAuto.replaceChildren();
      const aTop=element("div","","djm-ab-top");
      aTop.append(element("span","Original · Auto"));
      if (playingMode==="auto") aTop.append(element("span","● PLAYING","djm-live is-auto"));
      abAuto.append(aTop,element("div",autoInfo.main,"djm-ab-main"),element("div",autoInfo.sub,"djm-ab-sub"));

      const editKind=row.saved?"Saved Edit":customNow?"Custom Edit":row.suggested?"Proposed Edit":"Same as Auto";
      abEdit.className="djm-ab-col"+(customNow?" is-custom-card":editedNow?" is-edit-card":"")+(playingMode==="edit"?" is-playing-edit":"");
      abEdit.replaceChildren();
      const eTop=element("div","","djm-ab-top");
      eTop.append(element("span",editKind));
      if (playingMode==="edit") eTop.append(element("span","● PLAYING","djm-live"));
      abEdit.append(eTop,element("div",editInfo.main,"djm-ab-main"),element("div",editInfo.sub,"djm-ab-sub"));

      preview.textContent=playingMode==="edit"?"■ Playing Edit":"▶ Hear Edit";
      preview.className=playingMode==="edit"?"is-playing-edit":"djm-btn-accent";
      original.textContent=playingMode==="auto"?"■ Playing Auto":"▶ Hear Auto";
      original.className=playingMode==="auto"?"is-playing-auto":"";
      stop.disabled=!active || saving;

      save.textContent=selected.length===1?"Save 1 edit":`Save all (${selected.length})`;
      save.disabled=!selected.length || selected.length!==validSelected.length || busy || !!collision;
      saveOne.textContent=row.saved?"Saved ✓":"Save this edit";
      saveOne.disabled=!onSave || !!row.saved || !row.transition || busy;
      marked.checked=!!row.selected && !row.saved;
      marked.disabled=!row.transition || !!row.saved || busy;
      preview.disabled=!row.transition || busy;
      original.disabled=busy;
      reset.disabled=!!row.saved || busy;
      startA.disabled=startB.disabled=duration.disabled=style.disabled=!!row.saved || saving;

      selectAllLabel.firstChild.textContent=`Select all proposed (${editable.length})`;
      selectAll.disabled=!editable.length || busy;
      selectAll.checked=editable.length>0 && editable.every(r=>r.selected);

      for (const opt of pair.options) {
        const r=rows[+opt.value];
        const tag=r.saved?"✔ ":r.selected?"✓ ":r.suggested?"★ ":"";
        opt.textContent=`${tag}#${r.index+1} · ${r.a.name} → ${r.b.name}`;
      }
      for (const p of pills.children) {
        const idx=+p.dataset.idx, r=rows[idx];
        p.className="djm-pill"+(idx===curRowIdx?" is-cur":"")+(r.saved?" is-saved":isCustomTweak(r)?" is-edit":r.suggested?" is-prop":"");
        if (p.lastChild) p.lastChild.textContent=`#${r.index+1}${r.saved?" ✓":idx===curRowIdx && playingMode?(playingMode==="edit"?" ♪E":" ♪A"):""}`;
      }
      const conflict=o=>T.clashMs(o,row.linesA,row.linesB);
      const before=conflict(row.current.overlap);
      if (collision) {
        notice.textContent=`Edits #${collision.index+1} and #${collision.index+2} overlap. Shorten one or uncheck one.`;
        jumpWarn.style.display="";
        jumpWarn.onclick=()=>{
          const targetIdx=rows.indexOf(collision);
          if (targetIdx>=0) jumpTo(targetIdx);
        };
      } else {
        jumpWarn.style.display="none";
        notice.textContent=!row.transition ? "Timing exceeds track or Spotify limits." :
          row.saved ? "Saved to Spotify Mix. Revert in Spotify Mix with Auto if needed." :
          before==null ? "No synchronized lyrics for this pair. Compare Auto vs Edit by ear." :
          `Vocal overlap · ${(before/1000).toFixed(1)}s (Auto) → ${(conflict(row.transition.overlap)/1000).toFixed(1)}s (Edit)`;
      }
    }

    function render(autoListen=false) {
      rebuildVisible();
      row=rows[curRowIdx];
      title.textContent=`#${row.index+1} · ${row.a.name} → ${row.b.name}`;
      bases=[row.base,...row.choices.filter(c=>T.recipe(c,row.a,row.b,c.overlap))];
      for (const {id,name} of stats.styles) {
        if (!bases.some(c=>c.preset.id===id))
          bases.push({...row.base,preset:{id,type:row.base.preset.type},styleName:name});
      }
      style.replaceChildren();
      bases.forEach((base,i)=>{
        const name=stats.styles.find(s=>s.id===base.preset.id)?.name ?? base.preset.id;
        const option=element("option",base.styleName || `${i===0?"Auto":base.overlap.isBeatmatched?"Beatmatched":"Alternative"} · ${name}`);
        option.value=String(i);style.append(option);
      });
      const t=row.transition || row.base;
      let sIdx=bases.findIndex(c=>c.preset?.id===t.preset?.id && c.overlap.isBeatmatched===t.overlap.isBeatmatched);
      if (sIdx<0) sIdx=bases.findIndex(c=>c.preset?.id===t.preset?.id);
      style.value=String(Math.max(0,sIdx));
      startA.value=t.overlap.startAMs/1000;
      startB.value=t.overlap.startBMs/1000;
      duration.value=t.overlap.durationMs/1000;
      status.textContent="";
      refresh();
      if (autoListen && row.transition && !saving) listen(row.transition,"edit");
    }

    function edit(fromStyle=false){
      const base=bases[+style.value];
      if (fromStyle && !base.styleName) {
        startA.value=base.overlap.startAMs/1000;
        startB.value=base.overlap.startBMs/1000;
        duration.value=base.overlap.durationMs/1000;
      }
      const o={...base.overlap,startAMs:Math.round(startA.valueAsNumber*1000),startBMs:Math.round(startB.valueAsNumber*1000),
        durationMs:Math.round(duration.valueAsNumber*1000)};
      if(o.isBeatmatched) {
        const bars=o.durationMs*base.overlap.durationBars/base.overlap.durationMs;
        if(Math.abs(bars-Math.round(bars))<0.001) o.durationBars=Math.round(bars);
        else { o.isBeatmatched=false; o.speedB=1; o.durationBars=0; }
      }
      row.transition=stats.max>0 && o.durationMs>stats.max ? null : T.recipe(base,row.a,row.b,o);
      if (!row.saved) row.selected=!!row.transition;
      status.textContent=o.isBeatmatched?"Check beat alignment by ear.":"Free timing · beatmatching off";
      refresh();
    }
    startA.oninput=startB.oninput=duration.oninput=()=>edit(false);
    style.onchange=()=>edit(true);
    reset.onclick=()=>{
      if (row.saved) return;
      row.transition=row.suggested || row.base;
      row.selected=!!row.suggested;
      render(false);
    };
    marked.onchange=()=>{row.selected=marked.checked;refresh();};
    selectAll.onchange=()=>{
      for (const r of editableRows()) r.selected=selectAll.checked;
      refresh();
    };

    async function halt() {
      playingMode=null;
      if(active) {active=false;try { await api.stopTransitionPreview(); } catch {}}
      if(!closed) refresh();
    }
    async function listen(t, mode="edit"){
      if (!t || saving) return;
      if (active && playingMode===mode) { await halt(); return; }
      pending=true;refresh();
      const {a,b}=row;
      try {
        if (active) { active=false; try { await api.stopTransitionPreview(); } catch {} }
        if(closed) return;
        active=true;
        playingMode=mode;
        status.textContent=mode==="edit"?`Listening to EDIT for #${row.index+1}…`:`Listening to AUTO for #${row.index+1}…`;
        await api.playTransitionPreview(t,uri,a.uri,b.uri);
        if(closed) await halt();
      } catch {active=false;playingMode=null;status.textContent="Preview unavailable. Check local playback in Spotify.";}
      finally {pending=false;if(!closed) refresh();}
    }
    function jumpTo(targetRowIdx, autoListen=false) {
      halt();
      curRowIdx=targetRowIdx;
      if (!visibleIdx.includes(curRowIdx)) filterMode="all";
      render(autoListen);
    }
    function step(delta) {
      const pos=visibleIdx.indexOf(curRowIdx);
      const nextPos=pos+delta;
      if (nextPos<0 || nextPos>=visibleIdx.length) return;
      jumpTo(visibleIdx[nextPos], autoPlay.checked);
    }
    prevBtn.onclick=()=>step(-1);
    nextBtn.onclick=()=>step(1);
    tabProp.onclick=()=>{if(filterMode!=="proposed"){halt();filterMode="proposed";render(false);}};
    tabAll.onclick=()=>{if(filterMode!=="all"){halt();filterMode="all";render(false);}};
    original.onclick=()=>listen(row.current,"auto");
    preview.onclick=()=>listen(row.transition,"edit");
    abAuto.onclick=()=>listen(row.current,"auto");
    abEdit.onclick=()=>listen(row.transition,"edit");
    stop.onclick=()=>halt();
    pair.onchange=()=>{halt();curRowIdx=+pair.value;render(autoPlay.checked);};
    saveOne.onclick=async()=>{
      if (saveOne.disabled || !onSave) return;
      saving=true;
      status.textContent=`Saving #${row.index+1} to Spotify Mix…`;
      refresh();
      try {
        await halt();
        await onSave([row]);
        row.saved=true;
        row.selected=false;
        status.textContent=`Saved #${row.index+1} to Spotify Mix.`;
      } catch (e) {
        status.textContent=e?.message || "Could not save this transition.";
      } finally {
        saving=false;
        refresh();
      }
    };
    const onKeyDown=(e)=>{
      if (closed || saving) return;
      const tag=document.activeElement?.tagName;
      if (tag==="INPUT" || tag==="SELECT" || tag==="TEXTAREA") return;
      if (e.key==="ArrowLeft") { e.preventDefault(); step(-1); }
      else if (e.key==="ArrowRight") { e.preventDefault(); step(1); }
      else if (e.key===" ") { e.preventDefault(); listen(row.transition,"edit"); }
      else if (e.key==="a" || e.key==="A") { e.preventDefault(); listen(row.current,"auto"); }
    };
    box.addEventListener("keydown",onKeyDown);
    cancel.onclick=()=>box.close();
    save.onclick=()=>{if(!save.disabled) box.close("save");};
    render(false);
    document.body.append(box);
    return new Promise(resolve=>{
      box.onclose=async()=>{
        closed=true;
        box.removeEventListener("keydown",onKeyDown);
        await halt();
        box.remove();
        resolve(box.returnValue==="save"?rows.filter(r=>r.selected && !r.saved && r.transition):[]);
      };
      box.showModal();
    });
  }

  return { confirm, filterModal, crawlerModal, progress, clear, tune, scanStatus };
})();
