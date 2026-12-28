/ip/dhcp-client/set [find interface=ether1] add-default-route=no
/ip/address/add address=192.168.10.10/24 interface=ether2
/ip/route/add dst-address=0.0.0.0/0 gateway=192.168.10.1
/ip/firewall/filter/add chain=input action=passthrough connection-state=new in-interface=ether2 src-address=!192.168.0.0/16 comment="counts connections from outside"
