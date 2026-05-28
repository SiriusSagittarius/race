(() => {
  "use strict";

  const canvas = document.getElementById("gameCanvas");
  const ctx = canvas.getContext("2d");
  const ui = {
    speed: document.getElementById("speed"),
    distance: document.getElementById("distance"),
    score: document.getElementById("score"),
    best: document.getElementById("bestScore"),
    nitroText: document.getElementById("nitroText"),
    nitroBar: document.getElementById("nitroBar"),
    health: document.getElementById("health"),
    start: document.getElementById("startScreen"),
    pause: document.getElementById("pauseScreen"),
    gameOver: document.getElementById("gameOverScreen"),
    countdown: document.getElementById("countdown"),
    finalScore: document.getElementById("finalScore"),
    finalDistance: document.getElementById("finalDistance")
  };

  const MAX_SPEED = 265;
  const BOOST_SPEED = 352;
  const TRAFFIC_COLORS = ["#ff367e", "#ffb83e", "#53a6ff", "#e8edf7", "#7c67ff"];
  const LANE_POSITIONS = [-0.68, 0, 0.68];
  const keys = new Set();
  const touch = { left: false, right: false, accelerate: false, brake: false, boost: false };
  const view = { width: 0, height: 0, dpr: 1, horizon: 0 };
  const state = {
    mode: "menu",
    speed: 0,
    distance: 0,
    score: 0,
    bonus: 0,
    best: getBestScore(),
    health: 3,
    nitro: 60,
    offset: 0,
    invincible: 0,
    boost: false,
    shake: 0,
    countdown: 0,
    trafficTimer: 0,
    pickupTimer: 0,
    traffic: [],
    pickups: [],
    particles: []
  };

  let previousTime = performance.now();

  function getBestScore() {
    try {
      return Number.parseInt(localStorage.getItem("neon-apex-best") || "0", 10);
    } catch (error) {
      return 0;
    }
  }

  function saveBestScore() {
    try {
      localStorage.setItem("neon-apex-best", String(state.best));
    } catch (error) {
      // Storage may be disabled in private browsing modes.
    }
  }

  function resizeCanvas() {
    const rect = canvas.getBoundingClientRect();
    view.width = Math.max(300, rect.width);
    view.height = Math.max(420, rect.height);
    view.dpr = Math.min(window.devicePixelRatio || 1, 2);
    view.horizon = view.height * 0.2;
    canvas.width = Math.floor(view.width * view.dpr);
    canvas.height = Math.floor(view.height * view.dpr);
    ctx.setTransform(view.dpr, 0, 0, view.dpr, 0, 0);
  }

  function resetRace() {
    state.speed = 0;
    state.distance = 0;
    state.score = 0;
    state.bonus = 0;
    state.health = 3;
    state.nitro = 60;
    state.offset = 0;
    state.invincible = 0;
    state.boost = false;
    state.shake = 0;
    state.trafficTimer = 1.4;
    state.pickupTimer = 2.6;
    state.traffic.length = 0;
    state.pickups.length = 0;
    state.particles.length = 0;
    updateDashboard();
  }

  function startRace() {
    resetRace();
    state.mode = "countdown";
    state.countdown = 3;
    ui.start.hidden = true;
    ui.pause.hidden = true;
    ui.gameOver.hidden = true;
    ui.countdown.hidden = false;
  }

  function pauseRace() {
    if (state.mode === "playing") {
      state.mode = "paused";
      ui.pause.hidden = false;
    } else if (state.mode === "paused") {
      state.mode = "playing";
      ui.pause.hidden = true;
      previousTime = performance.now();
    }
  }

  function finishRace() {
    state.mode = "gameover";
    state.boost = false;
    state.speed = 0;
    ui.finalScore.textContent = formatNumber(state.score);
    ui.finalDistance.textContent = `${formatNumber(Math.floor(state.distance))} m`;
    ui.gameOver.hidden = false;
    ui.countdown.hidden = true;
    if (state.score > state.best) {
      state.best = state.score;
      saveBestScore();
    }
    updateDashboard();
  }

  function controls(action) {
    const map = {
      left: ["ArrowLeft", "KeyA"],
      right: ["ArrowRight", "KeyD"],
      accelerate: ["ArrowUp", "KeyW"],
      brake: ["ArrowDown", "KeyS"],
      boost: ["Space", "ShiftLeft", "ShiftRight"]
    };
    return touch[action] || map[action].some((key) => keys.has(key));
  }

  function update(dt) {
    if (state.mode === "countdown") {
      state.countdown -= dt;
      const number = Math.ceil(state.countdown);
      ui.countdown.textContent = number > 0 ? String(number) : "GO!";
      if (state.countdown <= -0.45) {
        ui.countdown.hidden = true;
        state.mode = "playing";
      }
      return;
    }

    if (state.mode !== "playing") {
      return;
    }

    const accelerating = controls("accelerate");
    const braking = controls("brake");
    const requestedBoost = controls("boost") && state.nitro > 0 && state.speed > 30;
    state.boost = requestedBoost;

    if (accelerating) {
      state.speed += (state.boost ? 174 : 108) * dt;
    } else {
      state.speed -= 43 * dt;
    }
    if (braking) {
      state.speed -= 184 * dt;
    }

    if (state.boost) {
      state.nitro = Math.max(0, state.nitro - 29 * dt);
      emitBoostParticles(dt);
    } else {
      state.nitro = Math.min(100, state.nitro + 2.2 * dt);
    }

    const speedLimit = state.boost ? BOOST_SPEED : MAX_SPEED;
    if (state.speed > speedLimit) {
      state.speed -= 102 * dt;
    }
    state.speed = clamp(state.speed, 0, BOOST_SPEED);

    const steering = (controls("right") ? 1 : 0) - (controls("left") ? 1 : 0);
    const steeringGrip = 1.22 + state.speed / MAX_SPEED;
    state.offset += steering * steeringGrip * dt;
    state.offset = clamp(state.offset, -1.03, 1.03);

    if (Math.abs(state.offset) > 0.87) {
      state.speed = Math.max(0, state.speed - 105 * dt);
      emitDustParticles(dt);
    }

    state.distance += state.speed / 3.6 * dt;
    state.score = Math.floor(state.distance * 2.5 + state.bonus);
    state.invincible = Math.max(0, state.invincible - dt);
    state.shake = Math.max(0, state.shake - dt);

    updateTraffic(dt);
    updatePickups(dt);
    updateParticles(dt);
    updateDashboard();
  }

  function updateTraffic(dt) {
    if (state.speed > 22) {
      state.trafficTimer -= dt;
      if (state.trafficTimer <= 0) {
        spawnTraffic();
        const pace = clamp(state.speed / MAX_SPEED, 0, 1);
        state.trafficTimer = random(0.56, 1.2) - pace * 0.22;
      }
    }

    for (let index = state.traffic.length - 1; index >= 0; index -= 1) {
      const car = state.traffic[index];
      const closingSpeed = Math.max(32, state.speed - car.speed + 78);
      car.progress += closingSpeed / 280 * dt;

      if (car.progress > 0.62 && car.progress < 1.08 && overlaps(playerRect(), trafficRect(car))) {
        crash(car);
        state.traffic.splice(index, 1);
        continue;
      }
      if (car.progress > 1.16) {
        state.bonus += 85;
        state.traffic.splice(index, 1);
      }
    }
  }

  function spawnTraffic() {
    const blocked = state.traffic
      .filter((car) => car.progress < 0.24)
      .map((car) => car.lane);
    const choices = [0, 1, 2].filter((lane) => !blocked.includes(lane));
    const lane = choices.length ? choices[Math.floor(Math.random() * choices.length)] : Math.floor(Math.random() * 3);
    state.traffic.push({
      lane,
      progress: 0.015,
      speed: random(72, 178),
      color: TRAFFIC_COLORS[Math.floor(Math.random() * TRAFFIC_COLORS.length)]
    });
  }

  function updatePickups(dt) {
    if (state.speed > 30) {
      state.pickupTimer -= dt;
      if (state.pickupTimer <= 0) {
        state.pickups.push({
          lane: Math.floor(Math.random() * 3),
          progress: 0.02,
          spin: Math.random() * Math.PI * 2
        });
        state.pickupTimer = random(3.3, 6.1);
      }
    }

    for (let index = state.pickups.length - 1; index >= 0; index -= 1) {
      const pickup = state.pickups[index];
      pickup.progress += Math.max(52, state.speed + 25) / 292 * dt;
      pickup.spin += dt * 6;
      if (pickup.progress > 0.78 && overlaps(playerRect(), pickupRect(pickup))) {
        state.nitro = Math.min(100, state.nitro + 34);
        state.bonus += 300;
        burstPickup(pickup);
        state.pickups.splice(index, 1);
      } else if (pickup.progress > 1.13) {
        state.pickups.splice(index, 1);
      }
    }
  }

  function crash(car) {
    if (state.invincible > 0) {
      return;
    }
    state.health -= 1;
    state.speed *= 0.38;
    state.invincible = 1.65;
    state.shake = 0.34;
    burstCrash(trafficRect(car));
    if (state.health <= 0) {
      finishRace();
    }
  }

  function emitBoostParticles(dt) {
    if (Math.random() > dt * 52) {
      return;
    }
    const car = playerRect();
    state.particles.push({
      x: car.x + random(car.w * 0.3, car.w * 0.7),
      y: car.y + car.h * 0.9,
      vx: random(-13, 13),
      vy: random(95, 170),
      size: random(3, 8),
      life: random(0.17, 0.34),
      maxLife: 0.34,
      color: Math.random() > 0.45 ? "#13e5ff" : "#ff4d91"
    });
  }

  function emitDustParticles(dt) {
    if (Math.random() > dt * 23) {
      return;
    }
    const car = playerRect();
    state.particles.push({
      x: car.x + (state.offset > 0 ? car.w : 0),
      y: car.y + car.h * 0.84,
      vx: random(-35, 35),
      vy: random(26, 75),
      size: random(3, 7),
      life: random(0.32, 0.58),
      maxLife: 0.58,
      color: "#d9ad68"
    });
  }

  function burstPickup(pickup) {
    const rect = pickupRect(pickup);
    for (let count = 0; count < 14; count += 1) {
      state.particles.push({
        x: rect.x + rect.w / 2,
        y: rect.y + rect.h / 2,
        vx: random(-82, 82),
        vy: random(-82, 82),
        size: random(2, 7),
        life: random(0.28, 0.7),
        maxLife: 0.7,
        color: count % 2 ? "#18e5ff" : "#62ffc2"
      });
    }
  }

  function burstCrash(rect) {
    for (let count = 0; count < 25; count += 1) {
      state.particles.push({
        x: rect.x + rect.w / 2,
        y: rect.y + rect.h / 2,
        vx: random(-150, 150),
        vy: random(-130, 115),
        size: random(3, 11),
        life: random(0.3, 0.9),
        maxLife: 0.9,
        color: count % 3 ? "#ff457d" : "#ffc04d"
      });
    }
  }

  function updateParticles(dt) {
    for (let index = state.particles.length - 1; index >= 0; index -= 1) {
      const particle = state.particles[index];
      particle.life -= dt;
      particle.x += particle.vx * dt;
      particle.y += particle.vy * dt;
      particle.size *= 0.986;
      if (particle.life <= 0) {
        state.particles.splice(index, 1);
      }
    }
  }

  function render() {
    ctx.save();
    const shakeX = state.shake > 0 ? random(-5, 5) : 0;
    const shakeY = state.shake > 0 ? random(-4, 4) : 0;
    ctx.translate(shakeX, shakeY);
    drawSky();
    drawRoad();

    const visible = [
      ...state.pickups.map((item) => ({ type: "pickup", item })),
      ...state.traffic.map((item) => ({ type: "traffic", item }))
    ].sort((a, b) => a.item.progress - b.item.progress);
    visible.forEach((entry) => {
      if (entry.type === "traffic") {
        drawTraffic(entry.item);
      } else {
        drawPickup(entry.item);
      }
    });

    drawPlayer();
    drawParticles();
    ctx.restore();
  }

  function drawSky() {
    const sky = ctx.createLinearGradient(0, 0, 0, view.height);
    sky.addColorStop(0, "#060a19");
    sky.addColorStop(0.32, "#111a35");
    sky.addColorStop(0.5, "#15213a");
    sky.addColorStop(1, "#071316");
    ctx.fillStyle = sky;
    ctx.fillRect(0, 0, view.width, view.height);

    const glow = ctx.createRadialGradient(view.width * 0.52, view.horizon, 4, view.width * 0.52, view.horizon, view.width * 0.34);
    glow.addColorStop(0, "rgba(255, 52, 126, 0.24)");
    glow.addColorStop(1, "rgba(255, 52, 126, 0)");
    ctx.fillStyle = glow;
    ctx.fillRect(0, 0, view.width, view.horizon * 2.2);

    for (let star = 0; star < 32; star += 1) {
      const x = (star * 173.2) % view.width;
      const y = 16 + (star * 47.9) % (view.horizon * 0.7);
      const sparkle = 0.35 + Math.sin(performance.now() / 800 + star) * 0.2;
      ctx.globalAlpha = sparkle;
      ctx.fillStyle = "#c9dcff";
      ctx.fillRect(x, y, star % 3 === 0 ? 2 : 1, 1);
    }
    ctx.globalAlpha = 1;

    ctx.fillStyle = "#090f21";
    for (let building = 0; building < 26; building += 1) {
      const width = view.width / 22;
      const x = building * width - width * 0.25;
      const height = 12 + (building * 23) % 48;
      ctx.fillRect(x, view.horizon - height, width - 3, height);
      if (building % 3 === 0) {
        ctx.fillStyle = "rgba(25, 228, 255, 0.38)";
        ctx.fillRect(x + 7, view.horizon - height + 8, 2, 4);
        ctx.fillStyle = "#090f21";
      }
    }
  }

  function drawRoad() {
    const segments = 34;
    ctx.fillStyle = "#071b19";
    ctx.fillRect(0, view.horizon, view.width, view.height - view.horizon);

    for (let index = 0; index < segments; index += 1) {
      const a = roadAt(index / segments);
      const b = roadAt((index + 1) / segments);
      const band = (Math.floor(state.distance / 18) + index) % 2;
      ctx.fillStyle = band ? "#091c1c" : "#0c231f";
      quad(0, a.y, view.width, a.y, view.width, b.y, 0, b.y);
    }

    ctx.fillStyle = "#171b28";
    ctx.beginPath();
    for (let index = 0; index <= segments; index += 1) {
      const point = roadAt(index / segments);
      const x = point.center - point.half;
      index === 0 ? ctx.moveTo(x, point.y) : ctx.lineTo(x, point.y);
    }
    for (let index = segments; index >= 0; index -= 1) {
      const point = roadAt(index / segments);
      ctx.lineTo(point.center + point.half, point.y);
    }
    ctx.closePath();
    ctx.fill();

    for (let index = 0; index < segments; index += 1) {
      const a = roadAt(index / segments);
      const b = roadAt((index + 1) / segments);
      const widthA = Math.max(2, a.half * 0.065);
      const widthB = Math.max(2, b.half * 0.065);
      const stripe = (Math.floor(state.distance / 12) + index) % 2;
      ctx.fillStyle = stripe ? "#fb3077" : "#eef6ff";
      quad(a.center - a.half - widthA, a.y, a.center - a.half, a.y, b.center - b.half, b.y, b.center - b.half - widthB, b.y);
      quad(a.center + a.half, a.y, a.center + a.half + widthA, a.y, b.center + b.half + widthB, b.y, b.center + b.half, b.y);

      if ((Math.floor(state.distance / 8) + index) % 6 < 3) {
        ctx.fillStyle = "rgba(202, 221, 242, 0.8)";
        [-1 / 3, 1 / 3].forEach((lane) => {
          const lineA = Math.max(1, a.half * 0.012);
          const lineB = Math.max(1, b.half * 0.012);
          const xA = a.center + a.half * lane;
          const xB = b.center + b.half * lane;
          quad(xA - lineA, a.y, xA + lineA, a.y, xB + lineB, b.y, xB - lineB, b.y);
        });
      }
    }

    drawRoadLights();
  }

  function drawRoadLights() {
    for (let index = 3; index < 28; index += 5) {
      const position = (index / 30 + (state.distance % 42) / 760) % 1;
      const point = roadAt(position);
      const height = 8 + position * 45;
      const offset = point.half + 18 + position * 30;
      [-1, 1].forEach((side) => {
        const x = point.center + side * offset;
        ctx.strokeStyle = "rgba(102, 134, 162, 0.55)";
        ctx.lineWidth = 1 + position * 2;
        ctx.beginPath();
        ctx.moveTo(x, point.y);
        ctx.lineTo(x, point.y - height);
        ctx.stroke();
        ctx.fillStyle = side < 0 ? "#18e5ff" : "#ff357f";
        ctx.shadowBlur = 13;
        ctx.shadowColor = ctx.fillStyle;
        ctx.fillRect(x - 2 - position * 2, point.y - height - 3, 4 + position * 4, 3 + position * 2);
        ctx.shadowBlur = 0;
      });
    }
  }

  function roadAt(progress) {
    const t = clamp(progress, 0, 1.08);
    const depth = Math.pow(t, 0.78);
    const curveTime = state.distance * 0.0035;
    const curve = (
      Math.sin(curveTime + t * 2.2) * view.width * 0.074
      + Math.sin(curveTime * 0.42 + t * 5.1) * view.width * 0.031
    ) * (0.9 - t * 0.14);
    return {
      y: view.horizon + t * (view.height - view.horizon + 30),
      center: view.width / 2 + curve,
      half: lerp(view.width * 0.047, view.width * 0.45, depth)
    };
  }

  function progressY(progress) {
    return roadAt(Math.pow(clamp(progress, 0, 1.15), 0.78)).y;
  }

  function trafficRect(car) {
    const progress = Math.pow(clamp(car.progress, 0, 1.15), 0.78);
    const point = roadAt(progress);
    const scale = lerp(0.17, 1.04, Math.pow(clamp(car.progress, 0, 1), 0.7));
    const base = playerSize();
    const width = base.width * scale;
    const height = base.height * scale;
    const x = point.center + LANE_POSITIONS[car.lane] * point.half * 0.7;
    return { x: x - width / 2, y: point.y - height / 2, w: width, h: height };
  }

  function pickupRect(pickup) {
    const progress = Math.pow(clamp(pickup.progress, 0, 1.15), 0.78);
    const point = roadAt(progress);
    const size = lerp(8, 34, Math.pow(clamp(pickup.progress, 0, 1), 0.66));
    const x = point.center + LANE_POSITIONS[pickup.lane] * point.half * 0.7;
    return { x: x - size / 2, y: point.y - size / 2, w: size, h: size };
  }

  function playerSize() {
    const width = clamp(view.width * 0.079, 44, 84);
    return { width, height: width * 1.62 };
  }

  function playerRect() {
    const base = playerSize();
    const point = roadAt(0.83);
    const travel = point.half - base.width * 0.65;
    const x = point.center + state.offset * travel;
    return { x: x - base.width / 2, y: point.y - base.height / 2, w: base.width, h: base.height };
  }

  function drawTraffic(car) {
    const rect = trafficRect(car);
    drawCar(rect, car.color, false);
  }

  function drawPickup(pickup) {
    const rect = pickupRect(pickup);
    const centerX = rect.x + rect.w / 2;
    const centerY = rect.y + rect.h / 2;
    ctx.save();
    ctx.translate(centerX, centerY);
    ctx.rotate(pickup.spin);
    ctx.shadowColor = "#16e6ff";
    ctx.shadowBlur = rect.w * 0.8;
    ctx.fillStyle = "#16e6ff";
    ctx.beginPath();
    ctx.moveTo(0, -rect.h / 2);
    ctx.lineTo(rect.w / 2, 0);
    ctx.lineTo(0, rect.h / 2);
    ctx.lineTo(-rect.w / 2, 0);
    ctx.closePath();
    ctx.fill();
    ctx.fillStyle = "#ecfeff";
    ctx.fillRect(-rect.w * 0.12, -rect.h * 0.25, rect.w * 0.24, rect.h * 0.5);
    ctx.restore();
  }

  function drawPlayer() {
    const rect = playerRect();
    if (state.invincible > 0 && Math.floor(state.invincible * 12) % 2 === 0) {
      ctx.globalAlpha = 0.32;
    }
    if (state.boost) {
      ctx.fillStyle = "rgba(25, 228, 255, 0.25)";
      ctx.beginPath();
      ctx.moveTo(rect.x + rect.w * 0.28, rect.y + rect.h * 0.8);
      ctx.lineTo(rect.x + rect.w * 0.45, rect.y + rect.h * 1.45);
      ctx.lineTo(rect.x + rect.w * 0.54, rect.y + rect.h * 0.8);
      ctx.fill();
      ctx.beginPath();
      ctx.moveTo(rect.x + rect.w * 0.54, rect.y + rect.h * 0.8);
      ctx.lineTo(rect.x + rect.w * 0.7, rect.y + rect.h * 1.45);
      ctx.lineTo(rect.x + rect.w * 0.75, rect.y + rect.h * 0.8);
      ctx.fill();
    }
    drawCar(rect, "#17ddff", true);
    ctx.globalAlpha = 1;
  }

  function drawCar(rect, color, player) {
    const x = rect.x;
    const y = rect.y;
    const w = rect.w;
    const h = rect.h;
    ctx.save();
    ctx.shadowColor = color;
    ctx.shadowBlur = player ? 20 : 9;
    ctx.fillStyle = color;
    ctx.beginPath();
    ctx.moveTo(x + w * 0.25, y);
    ctx.lineTo(x + w * 0.75, y);
    ctx.lineTo(x + w * 0.92, y + h * 0.28);
    ctx.lineTo(x + w * 0.9, y + h * 0.86);
    ctx.lineTo(x + w * 0.72, y + h);
    ctx.lineTo(x + w * 0.28, y + h);
    ctx.lineTo(x + w * 0.1, y + h * 0.86);
    ctx.lineTo(x + w * 0.08, y + h * 0.28);
    ctx.closePath();
    ctx.fill();
    ctx.shadowBlur = 0;

    ctx.fillStyle = player ? "#09283a" : "#141f32";
    ctx.beginPath();
    ctx.moveTo(x + w * 0.3, y + h * 0.18);
    ctx.lineTo(x + w * 0.7, y + h * 0.18);
    ctx.lineTo(x + w * 0.77, y + h * 0.48);
    ctx.lineTo(x + w * 0.23, y + h * 0.48);
    ctx.closePath();
    ctx.fill();
    ctx.fillStyle = "rgba(183, 239, 255, 0.5)";
    ctx.fillRect(x + w * 0.35, y + h * 0.23, w * 0.3, h * 0.04);

    ctx.fillStyle = "#080a12";
    ctx.fillRect(x + w * 0.03, y + h * 0.3, w * 0.12, h * 0.25);
    ctx.fillRect(x + w * 0.85, y + h * 0.3, w * 0.12, h * 0.25);
    ctx.fillRect(x + w * 0.03, y + h * 0.68, w * 0.12, h * 0.22);
    ctx.fillRect(x + w * 0.85, y + h * 0.68, w * 0.12, h * 0.22);
    ctx.fillStyle = player ? "#f7fcff" : "#ff416f";
    ctx.fillRect(x + w * 0.2, y + h * 0.81, w * 0.16, h * 0.06);
    ctx.fillRect(x + w * 0.64, y + h * 0.81, w * 0.16, h * 0.06);
    ctx.restore();
  }

  function drawParticles() {
    state.particles.forEach((particle) => {
      ctx.globalAlpha = clamp(particle.life / particle.maxLife, 0, 1);
      ctx.fillStyle = particle.color;
      ctx.shadowColor = particle.color;
      ctx.shadowBlur = particle.size * 2;
      ctx.fillRect(particle.x, particle.y, particle.size, particle.size);
    });
    ctx.shadowBlur = 0;
    ctx.globalAlpha = 1;
  }

  function overlaps(first, second) {
    const paddingX = Math.min(first.w, second.w) * 0.18;
    const paddingY = Math.min(first.h, second.h) * 0.13;
    return first.x + paddingX < second.x + second.w - paddingX
      && first.x + first.w - paddingX > second.x + paddingX
      && first.y + paddingY < second.y + second.h - paddingY
      && first.y + first.h - paddingY > second.y + paddingY;
  }

  function quad(ax, ay, bx, by, cx, cy, dx, dy) {
    ctx.beginPath();
    ctx.moveTo(ax, ay);
    ctx.lineTo(bx, by);
    ctx.lineTo(cx, cy);
    ctx.lineTo(dx, dy);
    ctx.closePath();
    ctx.fill();
  }

  function updateDashboard() {
    ui.speed.textContent = String(Math.round(state.speed));
    ui.distance.textContent = formatNumber(Math.floor(state.distance));
    ui.score.textContent = formatNumber(state.score);
    ui.best.textContent = formatNumber(Math.max(state.best, state.score));
    ui.nitroText.textContent = `${Math.round(state.nitro)}%`;
    ui.nitroBar.style.width = `${state.nitro}%`;
    ui.health.textContent = `${state.health} / 3`;
  }

  function formatNumber(number) {
    return number.toLocaleString("de-DE");
  }

  function lerp(from, to, amount) {
    return from + (to - from) * amount;
  }

  function random(minimum, maximum) {
    return Math.random() * (maximum - minimum) + minimum;
  }

  function clamp(value, minimum, maximum) {
    return Math.max(minimum, Math.min(maximum, value));
  }

  function loop(time) {
    const dt = Math.min((time - previousTime) / 1000, 0.05);
    previousTime = time;
    update(dt);
    render();
    window.requestAnimationFrame(loop);
  }

  document.getElementById("startButton").addEventListener("click", startRace);
  document.getElementById("restartButton").addEventListener("click", startRace);
  document.getElementById("resumeButton").addEventListener("click", pauseRace);

  window.addEventListener("keydown", (event) => {
    if (["ArrowLeft", "ArrowRight", "ArrowUp", "ArrowDown", "Space"].includes(event.code)) {
      event.preventDefault();
    }
    keys.add(event.code);
    if ((event.code === "KeyP" || event.code === "Escape") && !event.repeat) {
      pauseRace();
    }
    if (event.code === "Enter" && !event.repeat && (state.mode === "menu" || state.mode === "gameover")) {
      startRace();
    }
  });

  window.addEventListener("keyup", (event) => {
    keys.delete(event.code);
  });

  document.querySelectorAll("[data-action]").forEach((button) => {
    const action = button.dataset.action;
    const release = () => {
      touch[action] = false;
      button.classList.remove("pressed");
    };
    button.addEventListener("pointerdown", (event) => {
      event.preventDefault();
      touch[action] = true;
      button.classList.add("pressed");
      button.setPointerCapture(event.pointerId);
    });
    button.addEventListener("pointerup", release);
    button.addEventListener("pointercancel", release);
    button.addEventListener("lostpointercapture", release);
  });

  window.addEventListener("blur", () => {
    keys.clear();
    Object.keys(touch).forEach((action) => {
      touch[action] = false;
    });
    if (state.mode === "playing") {
      pauseRace();
    }
  });

  const observer = new ResizeObserver(resizeCanvas);
  observer.observe(canvas);
  resizeCanvas();
  updateDashboard();
  window.requestAnimationFrame(loop);
})();
