-- Sentra BSS Route: Stockings (Collection Trip)
-- Coordinate frame: hive-facing yaw 0; 1 tile = 4 studs at calibrated unbuffed speed

return route({
  key = "collect:stockings",
  kind = "collect",
  target = "Stockings",
  steps = {
    branch(method("walk"), {
      ramp(),
      walk(47.25, "back", "left"),
      walk(40.5, "left"),
      walk(8.5, "back"),
      walk(43, "left"),
      walk(13, "forward"),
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
      wait(4950),
      keyUp("forward"),
      keyUp("left"),
      tap("jump"),
      wait(1500),
    }),
  },
})
