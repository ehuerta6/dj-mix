// Keep extension styles local to the confirmation and transient progress strip.
const DJMixUI = (() => {
  const style = document.createElement("style");
  style.textContent = `
dialog.djm-confirm,.djm-progress{box-sizing:border-box;background:#242424;color:#fff;border:1px solid #ffffff14;box-shadow:0 18px 64px #0009;font-family:inherit}
dialog.djm-confirm{margin:auto;padding:26px;width:min(474px,calc(100vw - 28px));max-height:90vh;border-radius:16px;overflow:auto}
.djm-confirm::backdrop{background:#000b;backdrop-filter:blur(4px)}
.djm-confirm .djm-brand,.djm-progress{display:flex;align-items:center;gap:10px}
.djm-confirm .djm-brand{color:#48e782;font-size:14px;font-weight:700}
.djm-confirm .djm-disc,.djm-progress .djm-disc{display:block;flex:none;width:24px;height:24px;border-radius:50%;background:radial-gradient(circle,#171717 8%,#45e783 10% 33%,transparent 35%),repeating-radial-gradient(circle,transparent 0 3px,#ffffff30 3px 4px),conic-gradient(#111,#666,#111,#555,#111);box-shadow:0 0 0 1px #ffffff50}
.djm-confirm h2{font-family:inherit;font-weight:800;font-size:26px;line-height:1.18;margin:18px 0 6px;letter-spacing:-.6px;color:white}
.djm-confirm .djm-name,.djm-progress small{display:block;font-size:14px;color:#c4c4c4;overflow-wrap:anywhere;line-height:1.45}
.djm-confirm label{display:flex;align-items:center;justify-content:space-between;font-size:14px;font-weight:700;margin:16px 0 12px}
.djm-confirm select{background:#161616;color:white;font:inherit;border:1px solid #696969;padding:8px 12px;border-radius:8px;cursor:pointer;color-scheme:dark}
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
.djm-confirm button:disabled{opacity:.5;cursor:wait}
.djm-confirm ol{padding:4px 14px;margin:12px 0 0;background:#191919;border-radius:10px;list-style:none}
.djm-confirm li{display:flex;align-items:center;gap:12px;padding:10px 0;font-size:14px;line-height:1.4}
.djm-confirm li+li{border-top:1px solid #ffffff12}
.djm-confirm li span{flex:1;min-width:0}
.djm-confirm li strong,.djm-confirm li small{display:block;text-overflow:ellipsis;white-space:nowrap;overflow:hidden}
.djm-confirm li small,.djm-confirm li>i{color:#bcbcbc;font-size:12px;font-style:normal;font-variant-numeric:tabular-nums}
.djm-confirm li b{background:#214434;color:#7ff5ab;padding:2px 6px;font-size:12px;border-radius:4px}
.djm-confirm p{font-size:14px;line-height:1.5;margin:14px 0 16px;color:#ccc}
.djm-confirm footer{position:sticky;bottom:0;background:#242424;box-shadow:0 12px 0 12px #242424;display:flex;align-items:center;justify-content:flex-end;flex-wrap:wrap;gap:8px}
.djm-confirm button{cursor:pointer;font-family:inherit;font-size:14px;font-weight:700;border:0;background:transparent;color:white;border-radius:30px;padding:12px 20px;min-height:44px}
.djm-confirm button:last-child{color:#051309;background:#1ed760}
.djm-confirm button:hover{background:#383838}
.djm-confirm button:last-child:hover{background:#3be477}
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
  .djm-confirm button{padding:10px 14px}
}
@media(max-height:720px){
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
      ["Fluidity", (r) => r.fluidityScore != null ? r.fluidityScore + "/100" : "—"],
      ["Compatible keys", (r) => r.keyPairs ? pct(1 - r.off / r.keyPairs) : "—"],
      ["Tempo jumps > 6%", (r) => r.bpmPairs ? r.badBpmJumps + " / " + r.bpmPairs : "—"],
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

  function opening(tracks, cues = []) {
    const list = element("ol");
    list.setAttribute("aria-label", "First tracks in the mix");
    tracks.forEach((track, i) => {
      const row = element("li"), info = element("span");
      const cue = i > 0 ? cues[i - 1] : null;
      const sub = (track.artists || []).join(", ") + (cue ? ` · Mix: ${cue.preset} ${cue.bars}b` : "");
      info.append(element("strong", track.title || "Untitled"), element("small", sub));
      row.append(element("i", String(i + 1)), info);
      if (track.bpm) row.append(element("i", Math.round(track.bpm) + " BPM"));
      if (track.cam) row.append(element("b", DJMixCore.camStr(track.cam)));
      list.append(row);
    });
    return list;
  }

  function confirm(name, action, count, review) {
    const dialog = element("dialog", "", "djm-confirm");
    dialog.setAttribute("aria-label", action);
    const brand = element("div", "", "djm-brand");
    brand.append(element("i", "", "djm-disc"), element("span", "DJ Mix"));
    dialog.append(brand, element("h2", action + "?"),
      element("div", `${name} · ${count} ${review ? "tracks" : "items"}`, "djm-name"));

    const actions = element("footer");
    const label = review ? (review.existing ? "Apply mix" : "Create copy") :
      action === "Restore previous order" ? "Restore order" : action;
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
      const preview = element("div");
      const status = element("small", "", "djm-status");
      status.setAttribute("role", "status");
      function dnaCard(dna, activePreset) {
        if (!dna || !dna.hasData) return null;
        const box = element("div", "", "djm-dna");
        const top = element("div", "", "djm-dna-top");
        const arcTag = activePreset === "auto" ? `Auto → ${presets[dna.recommendedPreset] || "Journey"}` : (presets[activePreset] || activePreset);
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
        const nodes = [comparison(review.before, current.report), opening(current.opening, current.cues)];
        if (card) nodes.unshift(card);
        preview.replaceChildren(...nodes);
        const manual = (current.cues || []).filter((c) => c.manual);
        const hint = manual.length
          ? ` Spotify Mix tip: ${manual.length} transition${manual.length === 1 ? "" : "s"} best tuned manually (e.g. #${manual[0].index}→#${manual[0].index + 1}: ${manual[0].preset} ${manual[0].bars}b).`
          : " All transitions fit Spotify Mix auto-blends.";
        status.textContent = "Based on available data." + hint;
      }
      render();
      select.onchange = async () => {
        if (select.disabled || closed) return;
        select.disabled = accept.disabled = true;
        status.textContent = "Updating preview…";
        accept.textContent = "Calculating…";
        try {
          const next = await review.calculate(select.value);
          if (closed) return;
          current = next;
          render();
        } catch {
          if (closed) return;
          select.value = current.preset;
          status.textContent = "Could not update. Showing the previous mix.";
        } finally {
          if (!closed) {
            select.disabled = accept.disabled = false;
            accept.textContent = label;
          }
        }
      };
      dialog.append(field, preview, status);
    }
    dialog.append(element("p", review && !review.existing ? "Your original playlist stays unchanged." :
      "This changes the order for everyone. Avoid edits until the update finishes."));
    cancel.onclick = () => dialog.close();
    accept.onclick = () => { if (!accept.disabled) dialog.close("apply"); };
    actions.append(cancel, accept);
    dialog.append(actions);
    document.body.append(dialog);
    return new Promise((resolve) => {
      dialog.onclose = () => {
        closed = true;
        dialog.remove();
        resolve(dialog.returnValue === "apply" && (current ?? true));
      };
      dialog.showModal();
    });
  }

  return { confirm, progress, clear };
})();
