-- Sentra BSS Route: Royal Jelly Dispenser (Collection Trip)
-- Coordinate frame: hive-facing yaw 0; 1 tile = 4 studs at calibrated unbuffed speed

return route({
  key = "collect:royaljellydis",
  kind = "collect",
  target = "Royal Jelly Dispenser",
  steps = {
    ramp(),
    cannon(),
    keyDown("interact"),
    wait(100),
    keyUp("interact"),
    keyDown("left"),
    wait(750),
    tap("jump"),
    tap("jump"),
    wait(2250),
    keyDown("forward"),
    wait(1000),
    keyUp("left"),
    wait(1000),
    keyUp("forward"),
    wait(2000),
    walk(13, "forward"),
  },
})
