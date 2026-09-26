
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

document.addEventListener('dragover', (event) => {
    event.preventDefault();
    event.dataTransfer.dropEffect = 'copy';
});

document.addEventListener('drop', async (event) => {
    event.preventDefault();
    event.stopPropagation();

    const files = event.dataTransfer?.files;
    if (!files || files.length === 0) {
        return;
    }

    for (let i = 0; i < files.length; i++) {
        const file = files[i];
        const response = await fetch('/api/upload_map', {
            method: 'POST',
            body: file
        });

        if (response.ok) {
            // Handle successful map upload
            console.log('Map uploaded successfully:', file.name);
            // reload page to show the new map in the gallery
            window.location.reload();

        }
        else {
            console.error('Error uploading map:', response.statusText);
        }
    }
});
