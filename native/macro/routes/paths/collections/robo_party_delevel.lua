-- Sentra BSS Route: Robo Party Delevel (Collection Trip)
-- Coordinate frame: hive-facing yaw 0; 1 tile = 4 studs at calibrated unbuffed speed

return route({
  key = "collect:rbpdelevel",
  kind = "collect",
  target = "Robo Party Delevel",
  steps = {
    ramp(),
    cannon(),
    keyDown("interact"),
    wait(100),
    keyUp("interact"),
    keyDown("right"),
    wait(530),
    tap("jump"),
    tap("jump"),
    keyUp("right"),
    wait(3500),
    tap("jump"),
    wait(1200),
    walk(20, "right", "forward"),
    walk(8.5, "back"),
    keyDown("jump"),
    wait(200),
    keyUp("jump"),
    keyDown("right"),
    wait(250),
    keyUp("right"),
    wait(1000),
  },
})
