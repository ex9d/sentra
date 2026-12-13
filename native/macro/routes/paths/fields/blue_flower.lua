-- Sentra BSS Route: Blue Flower (Field Travel)
-- Coordinate frame: hive-facing yaw 0; 1 tile = 4 studs at calibrated unbuffed speed

return route({
  key = "field:blueflower",
  kind = "field",
  target = "Blue Flower",
  steps = {
    branch(method("cannon"), {
      ramp(),
      cannon(),
      keyDown("interact"),
      wait(100),
      keyUp("interact"),
      keyDown("left"),
      wait(675),
      tap("jump"),
      tap("jump"),
      wait(2000),
      keyUp("left"),
      wait(1250),
      tap("jump"),
      tap("camLeft"),
      tap("camLeft"),
      wait(1000),
    }, {
      ramp(),
      walk(86.875, "back", "left"),
      walk(28, "left"),
      tap("camLeft"),
      tap("camLeft"),
    }),
  },
})
