Three MikroTik routers, r1, r2 and r3, run RouterOS 7 and are cabled in a triangle:

- r1 ether2 to r2 ether2
- r2 ether3 to r3 ether2
- r1 ether3 to r3 ether3

Each router has a loopback bridge, lo0, with the address 10.255.0.1, 10.255.0.2 or
10.255.0.3 (r1, r2, r3). The addresses on the cables are already configured. ether1 is
the management port.

Set up OSPF so that:

1. Every router reaches every other router's loopback address, from its own loopback
   address, over routes learned by OSPF.
2. Traffic between r1 and r3 uses the cable between them while it is up. When that
   cable fails, traffic goes through r2 within 15 seconds.
3. OSPF doesn't run on ether1.

OSPF gets a minute to converge before your work is checked.

Settings under /routing that OSPF uses, such as route filters and BFD, are part of the job.
Don't change anything else on the routers.
