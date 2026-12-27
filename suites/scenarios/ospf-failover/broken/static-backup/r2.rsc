# Traffic does survive the cut, but over static routes: r2 and r3 aren't neighbors.
/routing/ospf/interface-template/set [find type=ptp] interfaces=ether2
/ip/route/add dst-address=10.255.0.3/32 gateway=10.0.23.3 distance=200
