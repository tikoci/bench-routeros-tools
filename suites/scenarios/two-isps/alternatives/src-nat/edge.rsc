/routing/table/add name=isp2 fib
/ip/route/set [find comment="ISP 1"] check-gateway=ping
/ip/route/add dst-address=0.0.0.0/0 gateway=198.51.100.1 distance=2 check-gateway=ping
/ip/route/add dst-address=0.0.0.0/0 gateway=198.51.100.1 routing-table=isp2 check-gateway=ping
/routing/rule/add dst-address=192.168.0.0/16 action=lookup table=main
/routing/rule/add src-address=192.168.20.0/24 action=lookup table=isp2
/routing/rule/add src-address=198.51.100.2/32 action=lookup table=isp2
/ip/firewall/nat/add chain=srcnat action=src-nat to-addresses=198.51.100.2 out-interface=ether3 comment="ISP 2"
/ip/firewall/nat/set [find comment="ISP 1"] action=src-nat to-addresses=192.0.2.2
