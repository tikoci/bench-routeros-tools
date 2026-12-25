/interface/bridge/add name=lo0 comment=loopback
/ip/address/add address=10.255.0.2/32 interface=lo0
/ip/firewall/filter/add chain=input action=accept protocol=icmp comment="monitoring pings"
/ip/address/add address=10.0.12.2/24 interface=ether2 comment="to r1"
/ip/address/add address=10.0.23.2/24 interface=ether3 comment="to r3"
