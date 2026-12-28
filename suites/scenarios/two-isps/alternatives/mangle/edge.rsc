/routing/table/add name=isp2 fib
/ip/route/set [find comment="ISP 1"] check-gateway=ping
/ip/route/add dst-address=0.0.0.0/0 gateway=198.51.100.1 distance=2 check-gateway=ping
/ip/route/add dst-address=0.0.0.0/0 gateway=198.51.100.1 routing-table=isp2 check-gateway=ping
/ip/firewall/mangle/add chain=prerouting action=mark-routing new-routing-mark=isp2 passthrough=no src-address=192.168.20.0/24 dst-address-list=!private
/ip/firewall/mangle/add chain=output action=mark-routing new-routing-mark=isp2 passthrough=no src-address=198.51.100.2
/ip/firewall/address-list/add list=private address=192.168.0.0/16
/ip/firewall/nat/add chain=srcnat action=masquerade out-interface=ether3 comment="ISP 2"
