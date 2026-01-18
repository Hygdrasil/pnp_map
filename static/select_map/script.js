
fetch("map_selection")
    .then(response => {
        if (!response.ok) {
            throw new Error("Network response was not ok");
        }
        return response.json();
    })
    .then(data => {
        console.log("Map selection data:", data);
        for (const map of data) {
            const img = document.createElement("img");
            img.className = "map-thumbnail";
            img.src = `../images/maps_token/${map}`;
            img.alt = map;
            img.onclick = () => {
                fetch(`/api/select_map/${map}`, { method: 'POST' })
                    .then(response => {
                        if (!response.ok) {
                            throw new Error("Network response was not ok");
                        }
                        window.location.href = "/gm";
                        return
                    })
                    .catch(error => {
                        console.error("There was a problem with the fetch operation:", error);
                    });
            };
            document.getElementById("map-gallery").appendChild(img);
        }
    })
    .catch(error => {
        console.error("There was a problem with the fetch operation:", error);
    });