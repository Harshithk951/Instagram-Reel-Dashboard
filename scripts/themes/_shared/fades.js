tl.fromTo("#reel", {opacity:0}, {opacity:1, duration:0.5}, 0);
tl.to("#reel", {opacity:0, duration:0.7}, "{{DURATION_SEC}} - 0.7");
tl.fromTo("audio[data-track-index='21']", {volume:0}, {volume:0.15, duration:0.5}, 0);
tl.to("audio[data-track-index='21']", {volume:0, duration:1.0}, "{{DURATION_SEC}} - 1.0");
