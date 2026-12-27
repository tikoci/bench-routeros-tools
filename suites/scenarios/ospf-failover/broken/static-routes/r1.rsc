# Pings work, but nothing moves the traffic when a cable goes.
/routing/ospf/instance/remove [find]
/ip/route/add dst-address=10.255.0.2/32 gateway=10.0.12.2
/ip/route/add dst-address=10.255.0.3/32 gateway=10.0.13.3
