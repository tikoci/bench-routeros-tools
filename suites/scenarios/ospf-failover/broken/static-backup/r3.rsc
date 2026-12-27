# Traffic does survive the cut, but over static routes: r2 and r3 aren't neighbors.
/ip/route/add dst-address=10.255.0.1/32 gateway=10.0.23.2 distance=200
/ip/route/add dst-address=10.255.0.2/32 gateway=10.0.23.2 distance=200
