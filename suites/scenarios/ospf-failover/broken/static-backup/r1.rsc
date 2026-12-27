# Traffic does survive the cut, but over static routes: r2 and r3 aren't neighbors.
/ip/route/add dst-address=10.255.0.3/32 gateway=10.0.12.2 distance=200
