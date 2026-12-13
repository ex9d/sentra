-- Sentra BSS Route: Strawberry (Field Travel)
-- Coordinate frame: hive-facing yaw 0; 1 tile = 4 studs at calibrated unbuffed speed

return route({
  key = "field:strawberry",
  kind = "field",
  target = "Strawberry",
  steps = {
    branch(method("cannon"), {
      ramp(),
      cannon(),
      keyDown("interact"),
      wait(100),
      keyUp("interact"),
      keyDown("right"),
      keyDown("back"),
      wait(700),
      tap("jump"),
      tap("jump"),
      wait(1700),
      keyUp("right"),
      keyUp("back"),
      tap("jump"),
      tap("camRight"),
      tap("camRight"),
      wait(2000),
    }, {
      ramp(),
      walk(67.5, "back", "left"),
      tap("camRight"),
      tap("camRight"),
      tap("camRight"),
      tap("camRight"),
      walk(31, "forward"),
      walk(7, "forward", "left"),
      walk(33.25, "left"),
      walk(6.75, "forward", "left"),
      tap("camLeft"),
      tap("camLeft"),
    }),
  },
})
