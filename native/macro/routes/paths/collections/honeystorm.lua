-- Sentra BSS Route: Honeystorm Summon (Collection Trip)
-- Coordinate frame: hive-facing yaw 0; 1 tile = 4 studs at calibrated unbuffed speed

return route({
  key = "collect:honeystorm",
  kind = "collect",
  target = "Honeystorm Summon",
  steps = {
    branch(method("walk"), {
      ramp(),
      walk(44.75, "back", "left"),
      walk(52.5, "left"),
      walk(2.8, "back", "right"),
      walk(6.7, "back"),
      walk(40.5, "left"),
      walk(5, "back"),
      tap("camRight"),
      tap("camRight"),
    }, {
      ramp(),
      cannon(),
      keyDown("interact"),
      wait(100),
      keyUp("interact"),
      keyDown("left"),
      keyDown("forward"),
      wait(1180),
      tap("jump"),
      tap("jump"),
      wait(5000),
      keyUp("forward"),
      keyUp("left"),
      tap("jump"),
      wait(1500),
      walk(10, "forward", "left"),
      walk(10, "back"),
      walk(7, "back", "right"),
      walk(9, "back"),
      tap("camRight"),
      tap("camRight"),
    }),
    wait(250),
  },
})
