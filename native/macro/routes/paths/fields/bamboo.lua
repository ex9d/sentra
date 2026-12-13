-- Sentra BSS Route: Bamboo (Field Travel)
-- Coordinate frame: hive-facing yaw 0; 1 tile = 4 studs at calibrated unbuffed speed

return route({
  key = "field:bamboo",
  kind = "field",
  target = "Bamboo",
  steps = {
    branch(method("cannon"), {
      ramp(),
      cannon(),
      keyDown("interact"),
      wait(100),
      keyUp("interact"),
      keyDown("left"),
      wait(1250),
      tap("jump"),
      tap("jump"),
      wait(1000),
      keyUp("left"),
      wait(1200),
      tap("jump"),
      tap("camLeft"),
      tap("camLeft"),
      wait(2000),
    }, {
      ramp(),
      walk(67.5, "back", "left"),
      tap("camRight"),
      tap("camRight"),
      tap("camRight"),
      tap("camRight"),
      walk(23.5, "forward"),
      walk(31.5, "forward", "right"),
      walk(10, "right"),
      tap("camRight"),
      tap("camRight"),
    }),
  },
})
