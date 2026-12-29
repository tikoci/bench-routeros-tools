/routing/table/add name=staff fib
/routing/table/add name=guest fib
/routing/table/add name=only-isp1 fib
/routing/table/add name=only-isp2 fib
/ip/route/remove [find comment="ISP 1"]
/ip/route/add dst-address=203.0.113.11/32 gateway=192.0.2.1 scope=10 comment="tells whether ISP 1 works"
/ip/route/add dst-address=203.0.113.12/32 gateway=198.51.100.1 scope=10 comment="tells whether ISP 2 works"
/ip/route/add dst-address=0.0.0.0/0 gateway=203.0.113.11 target-scope=11 check-gateway=ping
/ip/route/add dst-address=0.0.0.0/0 gateway=203.0.113.12 target-scope=11 check-gateway=ping distance=2
/ip/route/add dst-address=0.0.0.0/0 gateway=203.0.113.11 target-scope=11 check-gateway=ping routing-table=staff
/ip/route/add dst-address=0.0.0.0/0 gateway=203.0.113.12 target-scope=11 check-gateway=ping distance=2 routing-table=staff
/ip/route/add dst-address=0.0.0.0/0 gateway=203.0.113.12 target-scope=11 check-gateway=ping routing-table=guest
/ip/route/add dst-address=0.0.0.0/0 gateway=203.0.113.11 target-scope=11 check-gateway=ping distance=2 routing-table=guest
/ip/route/add dst-address=0.0.0.0/0 gateway=192.0.2.1 routing-table=only-isp1
/ip/route/add dst-address=0.0.0.0/0 gateway=198.51.100.1 routing-table=only-isp2
/ip/firewall/address-list/add list=private address=192.168.0.0/16
/ip/firewall/mangle/add chain=prerouting action=mark-routing new-routing-mark=staff passthrough=no src-address=192.168.10.0/24 dst-address-list=!private
/ip/firewall/mangle/add chain=prerouting action=mark-routing new-routing-mark=guest passthrough=no src-address=192.168.20.0/24 dst-address-list=!private
/ip/firewall/mangle/add chain=output action=mark-routing new-routing-mark=only-isp1 passthrough=no src-address=192.0.2.2 dst-address-list=!private
/ip/firewall/mangle/add chain=output action=mark-routing new-routing-mark=only-isp2 passthrough=no src-address=198.51.100.2 dst-address-list=!private
/ip/firewall/nat/add chain=srcnat action=masquerade out-interface=ether3 comment="ISP 2"
